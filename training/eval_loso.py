#!/usr/bin/env python3
"""
Evaluate LOSO LoRA adapters on each held-out subject fold using CUDA,
track evaluation history across runs, and plot summary/trend charts & tables.

Metrics per fold:
- json_valid_rate: fraction of held-out samples producing valid JSON card arrays
- card_count_match: predicted cards vs ground-truth cards
- token_f1: average bag-of-tokens F1 across aligned flashcards

Outputs (in outputs/loso_adapters/ by default):
- loso_summary.json
- eval_history.json
- loso_eval_table.csv
- loso_eval_charts.png

Usage:
    python training/eval_loso.py
    python training/eval_loso.py --fold fold_01_cellular_biology
    python training/eval_loso.py --plot-only
"""

import argparse
import csv
import gc
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
FOLDS_DIR = ROOT_DIR / "data" / "loso_folds"
ADAPTERS_DIR = ROOT_DIR / "outputs" / "loso_adapters"
DEFAULT_CONFIG = Path(__file__).resolve().parent / "configs" / "qwen2.5_3b_lora.yaml"


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    with open(path, "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def tokenize_words(text: str) -> List[str]:
    return re.findall(r"\w+", text.lower())


def f1_score(pred: str, ref: str) -> float:
    p_toks = tokenize_words(pred)
    r_toks = tokenize_words(ref)
    if not p_toks or not r_toks:
        return 0.0
    p_counts: Dict[str, int] = {}
    for t in p_toks:
        p_counts[t] = p_counts.get(t, 0) + 1
    overlap = 0
    for t in r_toks:
        if p_counts.get(t, 0) > 0:
            overlap += 1
            p_counts[t] -= 1
    if overlap == 0:
        return 0.0
    prec = overlap / len(p_toks)
    rec = overlap / len(r_toks)
    return 2 * prec * rec / (prec + rec)


def parse_json_cards(raw_text: str) -> Tuple[bool, List[Dict[str, str]]]:
    cleaned = raw_text.strip()
    if "```" in cleaned:
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.MULTILINE)
        cleaned = re.sub(r"```\s*$", "", cleaned, flags=re.MULTILINE).strip()
    match = re.search(r"\[\s*\{[\s\S]*\}\s*\]", cleaned)
    if not match:
        return False, []
    try:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, list):
            cards = [
                {
                    "front": str(c.get("front") or c.get("question") or "").strip(),
                    "back": str(c.get("back") or c.get("answer") or "").strip(),
                }
                for c in parsed
                if isinstance(c, dict)
            ]
            return True, [c for c in cards if c["front"] and c["back"]]
    except Exception:
        pass
    return False, []


def linear_trend(xs: List[float], ys: List[float]) -> Tuple[List[float], float]:
    """Compute ordinary least-squares trendline y = m*x + b and slope m."""
    n = len(xs)
    if n < 2 or len(ys) != n:
        return list(ys), 0.0
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    denom = sum((x - mean_x) ** 2 for x in xs)
    if denom == 0:
        return [mean_y] * n, 0.0
    slope = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys)) / denom
    intercept = mean_y - slope * mean_x
    return [slope * x + intercept for x in xs], slope


def evaluate_fold(fold_dir: Path, adapter_dir: Path, cfg: Dict[str, Any]) -> Dict[str, Any]:
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA is required for evaluation.")

    model_cfg = cfg["model"]
    eval_cfg = cfg.get("eval", {})
    bnb_config = BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type=model_cfg.get("bnb_4bit_quant_type", "nf4"),
        bnb_4bit_compute_dtype=torch.float16,
        bnb_4bit_use_double_quant=True,
    )

    tokenizer = AutoTokenizer.from_pretrained(model_cfg["name"], trust_remote_code=False)
    try:
        base_model = AutoModelForCausalLM.from_pretrained(
            model_cfg["name"],
            quantization_config=bnb_config,
            dtype=torch.float16,
            device_map="auto",
            trust_remote_code=False,
        )
    except TypeError:
        base_model = AutoModelForCausalLM.from_pretrained(
            model_cfg["name"],
            quantization_config=bnb_config,
            torch_dtype=torch.float16,
            device_map="auto",
            trust_remote_code=False,
        )
    model = PeftModel.from_pretrained(base_model, str(adapter_dir))
    model.eval()

    val_rows = load_jsonl(fold_dir / "val.jsonl")
    valid_count = 0
    sample_f1s: List[float] = []
    predictions = []

    for row in val_rows:
        prompt = tokenizer.apply_chat_template(
            row["messages"][:-1], tokenize=False, add_generation_prompt=True
        )
        inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
        with torch.no_grad():
            outputs = model.generate(
                **inputs,
                max_new_tokens=int(eval_cfg.get("max_new_tokens", 1024)),
                do_sample=bool(eval_cfg.get("do_sample", False)),
            )
        raw_pred = tokenizer.decode(outputs[0][inputs.input_ids.shape[1]:], skip_special_tokens=True)
        is_valid, pred_cards = parse_json_cards(raw_pred)
        ref_cards = json.loads(row["messages"][-1]["content"])

        if is_valid:
            valid_count += 1

        pair_f1s = []
        for idx, ref in enumerate(ref_cards):
            if idx < len(pred_cards):
                q_f1 = f1_score(pred_cards[idx]["front"], ref["front"])
                a_f1 = f1_score(pred_cards[idx]["back"], ref["back"])
                pair_f1s.append((q_f1 + a_f1) / 2.0)
            else:
                pair_f1s.append(0.0)
        mean_sample_f1 = sum(pair_f1s) / max(len(pair_f1s), 1)
        sample_f1s.append(mean_sample_f1)

        predictions.append(
            {
                "id": row["id"],
                "topic": row["topic"],
                "json_valid": is_valid,
                "pred_count": len(pred_cards),
                "ref_count": len(ref_cards),
                "token_f1": round(mean_sample_f1, 4),
                "predicted_cards": pred_cards,
            }
        )

    fold_result = {
        "fold_name": fold_dir.name,
        "num_samples": len(val_rows),
        "json_valid_rate": round(valid_count / max(len(val_rows), 1), 4),
        "mean_token_f1": round(sum(sample_f1s) / max(len(sample_f1s), 1), 4),
        "predictions": predictions,
    }
    with open(adapter_dir / "eval_results.json", "w", encoding="utf-8") as f:
        json.dump(fold_result, f, indent=2, ensure_ascii=False)

    del model, base_model, tokenizer
    gc.collect()
    torch.cuda.empty_cache()
    return fold_result


def load_existing_summary(adapters_dir: Path) -> Dict[str, Any]:
    """Load loso_summary.json, or reconstruct it from per-fold eval_results.json."""
    summary_path = adapters_dir / "loso_summary.json"
    if summary_path.exists():
        with open(summary_path, "r", encoding="utf-8") as f:
            return json.load(f)

    per_fold = []
    if adapters_dir.exists():
        for fold_dir in sorted(d for d in adapters_dir.iterdir() if d.is_dir()):
            eval_file = fold_dir / "eval_results.json"
            if eval_file.exists():
                with open(eval_file, "r", encoding="utf-8") as f:
                    res = json.load(f)
                per_fold.append(
                    {
                        "fold_name": res.get("fold_name", fold_dir.name),
                        "num_samples": res.get("num_samples", 0),
                        "json_valid_rate": res.get("json_valid_rate", 0.0),
                        "mean_token_f1": res.get("mean_token_f1", 0.0),
                    }
                )

    if not per_fold:
        raise FileNotFoundError(
            f"No loso_summary.json or eval_results.json found in {adapters_dir}."
        )

    return {
        "folds_evaluated": len(per_fold),
        "overall_json_valid_rate": round(
            sum(r["json_valid_rate"] for r in per_fold) / len(per_fold), 4
        ),
        "overall_mean_token_f1": round(
            sum(r["mean_token_f1"] for r in per_fold) / len(per_fold), 4
        ),
        "per_fold": per_fold,
    }


def collect_training_curves(
    adapters_dir: Path, fold_names: List[str]
) -> Tuple[Dict[str, Dict[str, float]], Dict[str, Dict[str, List[Tuple[float, float]]]]]:
    """Read train_metrics.json and checkpoint trainer_state.json logs when available."""
    fold_losses: Dict[str, Dict[str, float]] = {}
    epoch_curves: Dict[str, Dict[str, List[Tuple[float, float]]]] = {}

    for fold_name in fold_names:
        fold_dir = adapters_dir / fold_name
        metrics_file = fold_dir / "train_metrics.json"
        if metrics_file.exists():
            try:
                with open(metrics_file, "r", encoding="utf-8") as f:
                    tm = json.load(f)
                fold_losses[fold_name] = {
                    "train_loss": float(tm["train_loss"]),
                    "eval_loss": float(tm["eval_loss"]),
                }
            except Exception:
                pass

        # Look for latest trainer_state.json inside checkpoints/
        ckpt_states = sorted((fold_dir / "checkpoints").glob("**/trainer_state.json"))
        if not ckpt_states and (fold_dir / "trainer_state.json").exists():
            ckpt_states = [fold_dir / "trainer_state.json"]

        if ckpt_states:
            try:
                with open(ckpt_states[-1], "r", encoding="utf-8") as f:
                    state = json.load(f)
                train_pts: List[Tuple[float, float]] = []
                eval_pts: List[Tuple[float, float]] = []
                for entry in state.get("log_history", []):
                    epoch = entry.get("epoch")
                    if epoch is None:
                        continue
                    if "loss" in entry:
                        train_pts.append((float(epoch), float(entry["loss"])))
                    if "eval_loss" in entry:
                        eval_pts.append((float(epoch), float(entry["eval_loss"])))
                if train_pts or eval_pts:
                    epoch_curves[fold_name] = {
                        "train": train_pts,
                        "eval": eval_pts,
                    }
            except Exception:
                pass

    return fold_losses, epoch_curves


def record_eval_history(
    summary: Dict[str, Any], adapters_dir: Path, force_append: bool = True
) -> List[Dict[str, Any]]:
    """Persist cross-run evaluation snapshots for trend plotting."""
    history_path = adapters_dir / "eval_history.json"
    history: List[Dict[str, Any]] = []
    if history_path.exists():
        try:
            with open(history_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, list):
                history = loaded
        except Exception:
            history = []

    if force_append or not history:
        snapshot = {
            "run_index": len(history) + 1,
            "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "folds_evaluated": summary.get("folds_evaluated", 0),
            "overall_json_valid_rate": summary.get("overall_json_valid_rate", 0.0),
            "overall_mean_token_f1": summary.get("overall_mean_token_f1", 0.0),
            "per_fold": summary.get("per_fold", []),
        }
        history.append(snapshot)
        adapters_dir.mkdir(parents=True, exist_ok=True)
        with open(history_path, "w", encoding="utf-8") as f:
            json.dump(history, f, indent=2)

    return history


def write_eval_csv_and_print_table(
    summary: Dict[str, Any],
    fold_losses: Dict[str, Dict[str, float]],
    adapters_dir: Path,
) -> Path:
    """Write loso_eval_table.csv and print an aligned console table."""
    adapters_dir.mkdir(parents=True, exist_ok=True)
    csv_path = adapters_dir / "loso_eval_table.csv"

    per_fold = summary.get("per_fold", [])
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "fold_name",
                "num_samples",
                "json_valid_rate",
                "mean_token_f1",
                "train_loss",
                "eval_loss",
            ]
        )
        for row in per_fold:
            losses = fold_losses.get(row["fold_name"], {})
            writer.writerow(
                [
                    row["fold_name"],
                    row.get("num_samples", 0),
                    row.get("json_valid_rate", 0.0),
                    row.get("mean_token_f1", 0.0),
                    round(losses["train_loss"], 4) if "train_loss" in losses else "",
                    round(losses["eval_loss"], 4) if "eval_loss" in losses else "",
                ]
            )
        writer.writerow(
            [
                "OVERALL_MEAN",
                sum(r.get("num_samples", 0) for r in per_fold),
                summary.get("overall_json_valid_rate", 0.0),
                summary.get("overall_mean_token_f1", 0.0),
                "",
                "",
            ]
        )

    # Pretty terminal table
    print("\n" + "=" * 78)
    print(f"{'Fold':<28} {'N':>4} {'JSON Valid':>11} {'Token F1':>10} {'Train Loss':>11} {'Eval Loss':>10}")
    print("-" * 78)
    for row in per_fold:
        losses = fold_losses.get(row["fold_name"], {})
        tr_str = f"{losses['train_loss']:.4f}" if "train_loss" in losses else "-"
        ev_str = f"{losses['eval_loss']:.4f}" if "eval_loss" in losses else "-"
        print(
            f"{row['fold_name']:<28} "
            f"{row.get('num_samples', 0):>4d} "
            f"{row.get('json_valid_rate', 0.0):>11.4f} "
            f"{row.get('mean_token_f1', 0.0):>10.4f} "
            f"{tr_str:>11} "
            f"{ev_str:>10}"
        )
    print("-" * 78)
    print(
        f"{'OVERALL MEAN':<28} "
        f"{sum(r.get('num_samples', 0) for r in per_fold):>4d} "
        f"{summary.get('overall_json_valid_rate', 0.0):>11.4f} "
        f"{summary.get('overall_mean_token_f1', 0.0):>10.4f} "
        f"{'-':>11} {'-':>10}"
    )
    print("=" * 78)
    return csv_path


def _short_fold_label(fold_name: str) -> str:
    return re.sub(r"^fold_\d+_", "", fold_name).replace("_", "\n")


def generate_eval_charts(
    summary: Dict[str, Any],
    fold_losses: Dict[str, Dict[str, float]],
    epoch_curves: Dict[str, Dict[str, List[Tuple[float, float]]]],
    history: List[Dict[str, Any]],
    adapters_dir: Path,
) -> Optional[Path]:
    """Render 4-panel Matplotlib dashboard (per-fold bars, loss bars, epoch curves, run trend)."""
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print(
            "[Warn] matplotlib is not installed in this environment. "
            "Run `pip install matplotlib` to generate PNG evaluation charts."
        )
        return None

    per_fold = summary.get("per_fold", [])
    if not per_fold:
        return None

    adapters_dir.mkdir(parents=True, exist_ok=True)
    chart_path = adapters_dir / "loso_eval_charts.png"

    fig, axes = plt.subplots(2, 2, figsize=(15, 10), dpi=150)
    fig.suptitle(
        f"LOSO Evaluation & Trend Dashboard (Mean Token F1: {summary.get('overall_mean_token_f1', 0.0):.4f} | "
        f"JSON Valid: {summary.get('overall_json_valid_rate', 0.0) * 100:.1f}%)",
        fontsize=14,
        fontweight="bold",
        y=0.98,
    )

    fold_names = [r["fold_name"] for r in per_fold]
    short_labels = [_short_fold_label(n) for n in fold_names]
    xs = list(range(len(fold_names)))
    f1_vals = [float(r.get("mean_token_f1", 0.0)) for r in per_fold]
    json_vals = [float(r.get("json_valid_rate", 0.0)) for r in per_fold]

    # Panel 1: Per-fold Mean Token F1 & JSON Validity + F1 Mean / Trend
    ax1 = axes[0, 0]
    width = 0.36
    b1 = ax1.bar([x - width / 2 for x in xs], f1_vals, width=width, label="Mean Token F1", color="#4f46e5")
    b2 = ax1.bar([x + width / 2 for x in xs], json_vals, width=width, label="JSON Valid Rate", color="#10b981", alpha=0.85)
    mean_f1 = float(summary.get("overall_mean_token_f1", 0.0))
    ax1.axhline(mean_f1, color="#312e81", linestyle="--", linewidth=1.3, label=f"Mean F1 ({mean_f1:.3f})")
    if len(xs) >= 2:
        trend_y, slope = linear_trend([float(x) for x in xs], f1_vals)
        ax1.plot(xs, trend_y, color="#f59e0b", marker="o", linewidth=2, label=f"F1 Trend (slope {slope:+.3f})")
    for bar in b1:
        h = bar.get_height()
        ax1.text(bar.get_x() + bar.get_width() / 2, h + 0.02, f"{h:.2f}", ha="center", va="bottom", fontsize=8)
    for bar in b2:
        h = bar.get_height()
        ax1.text(bar.get_x() + bar.get_width() / 2, h + 0.02, f"{h:.2f}", ha="center", va="bottom", fontsize=8)
    ax1.set_title("Per-Fold Token F1 & JSON Validity")
    ax1.set_xticks(xs)
    ax1.set_xticklabels(short_labels, fontsize=8)
    ax1.set_ylim(0, 1.28)
    ax1.set_ylabel("Score (0.0 – 1.0)")
    ax1.grid(axis="y", linestyle=":", alpha=0.5)
    ax1.legend(loc="upper right", ncol=2, fontsize=8)

    # Panel 2: Train Loss vs Eval Loss per Fold
    ax2 = axes[0, 1]
    loss_folds = [n for n in fold_names if n in fold_losses]
    if loss_folds:
        l_xs = list(range(len(loss_folds)))
        tr_vals = [fold_losses[n]["train_loss"] for n in loss_folds]
        ev_vals = [fold_losses[n]["eval_loss"] for n in loss_folds]
        ax2.bar([x - width / 2 for x in l_xs], tr_vals, width=width, label="Train Loss", color="#0284c7")
        ax2.bar([x + width / 2 for x in l_xs], ev_vals, width=width, label="Eval Loss", color="#e11d48")
        if len(l_xs) >= 2:
            ev_trend, ev_slope = linear_trend([float(x) for x in l_xs], ev_vals)
            ax2.plot(l_xs, ev_trend, color="#881337", linestyle="--", marker="o", linewidth=1.6, label=f"Eval Trend ({ev_slope:+.3f})")
        ax2.set_xticks(l_xs)
        ax2.set_xticklabels([_short_fold_label(n) for n in loss_folds], fontsize=8)
        ax2.set_ylabel("Cross-Entropy Loss")
        ax2.grid(axis="y", linestyle=":", alpha=0.5)
        ax2.legend(fontsize=8)
    else:
        ax2.text(
            0.5,
            0.5,
            "No train_metrics.json found.\nRun train_loso.py to record train/eval loss.",
            ha="center",
            va="center",
            fontsize=10,
            color="#64748b",
            transform=ax2.transAxes,
        )
    ax2.set_title("Train vs. Validation Loss by Fold")

    # Panel 3: Epoch Loss Curves (from trainer_state.json) or Per-Fold Summary Trend
    ax3 = axes[1, 0]
    if epoch_curves:
        colors = ["#4f46e5", "#059669", "#d97706", "#dc2626", "#7c3aed"]
        all_eval_pts: List[Tuple[float, float]] = []
        for idx, (fname, curves) in enumerate(sorted(epoch_curves.items())):
            c = colors[idx % len(colors)]
            short = re.sub(r"^fold_\d+_", "", fname)
            if curves.get("eval"):
                ex, ey = zip(*curves["eval"])
                ax3.plot(ex, ey, marker="o", linewidth=1.8, color=c, label=f"{short} (eval)")
                all_eval_pts.extend(curves["eval"])
            elif curves.get("train"):
                tx, ty = zip(*curves["train"])
                ax3.plot(tx, ty, linestyle=":", linewidth=1.4, color=c, label=f"{short} (train)")
        if len(all_eval_pts) >= 2:
            # Mean eval loss per rounded epoch trend
            by_epoch: Dict[float, List[float]] = {}
            for ep, val in all_eval_pts:
                key = round(ep, 1)
                by_epoch.setdefault(key, []).append(val)
            eps = sorted(by_epoch.keys())
            mean_eps = [sum(by_epoch[k]) / len(by_epoch[k]) for k in eps]
            ax3.plot(eps, mean_eps, color="#0f172a", linewidth=2.6, linestyle="--", label="Mean Eval Trend")
        ax3.set_xlabel("Epoch")
        ax3.set_ylabel("Loss")
        ax3.grid(True, linestyle=":", alpha=0.5)
        ax3.legend(fontsize=7, ncol=2)
        ax3.set_title("Training & Validation Loss Trend Across Epochs")
    else:
        # Fallback: F1 vs Fold Order Trend with annotated gap to overall mean
        ax3.plot(xs, f1_vals, marker="o", linewidth=2.2, color="#4f46e5", label="Fold Token F1")
        if len(xs) >= 2:
            trend_y, slope = linear_trend([float(x) for x in xs], f1_vals)
            ax3.plot(xs, trend_y, linestyle="--", linewidth=2, color="#f59e0b", label=f"Linear Trend ({slope:+.3f}/fold)")
        ax3.axhline(mean_f1, color="#64748b", linestyle=":", label=f"Overall Mean ({mean_f1:.3f})")
        ax3.set_xticks(xs)
        ax3.set_xticklabels(short_labels, fontsize=8)
        ax3.set_ylim(0, 1.05)
        ax3.set_ylabel("Mean Token F1")
        ax3.grid(True, linestyle=":", alpha=0.5)
        ax3.legend(fontsize=8)
        ax3.set_title("Fold Token F1 Trend (No checkpoint trainer_state.json)")

    # Panel 4: Cross-Run Evaluation Trend (eval_history.json)
    ax4 = axes[1, 1]
    if history:
        run_xs = [float(i + 1) for i in range(len(history))]
        run_f1s = [float(h.get("overall_mean_token_f1", 0.0)) for h in history]
        run_jsons = [float(h.get("overall_json_valid_rate", 0.0)) for h in history]
        ax4.plot(run_xs, run_f1s, marker="o", linewidth=2.2, color="#4f46e5", label="Overall Mean F1")
        ax4.plot(run_xs, run_jsons, marker="s", linewidth=2.0, color="#10b981", label="Overall JSON Valid")
        if len(run_xs) >= 2:
            hist_trend, hist_slope = linear_trend(run_xs, run_f1s)
            ax4.plot(
                run_xs,
                hist_trend,
                linestyle="--",
                linewidth=2.0,
                color="#f59e0b",
                label=f"F1 Run Trend ({hist_slope:+.4f}/run)",
            )
        for rx, rf in zip(run_xs, run_f1s):
            ax4.annotate(f"{rf:.3f}", (rx, rf), textcoords="offset points", xytext=(0, 8), ha="center", fontsize=8)
        ax4.set_xticks(run_xs)
        ax4.set_xticklabels([f"Run #{int(r)}" for r in run_xs], fontsize=8)
        ax4.set_ylim(0, 1.15)
        ax4.set_ylabel("Score")
        ax4.grid(True, linestyle=":", alpha=0.5)
        ax4.legend(loc="lower right", fontsize=8)
    ax4.set_title(f"Cross-Run Evaluation Trend ({len(history)} run(s) recorded)")

    plt.tight_layout(rect=[0, 0, 1, 0.95])
    fig.savefig(chart_path, dpi=150)
    plt.close(fig)
    return chart_path


def generate_eval_outputs(
    summary: Dict[str, Any],
    adapters_dir: Path,
    record_history: bool = True,
) -> Dict[str, Optional[str]]:
    """Generate CSV table, run-history trend JSON, and Matplotlib PNG chart."""
    fold_names = [r["fold_name"] for r in summary.get("per_fold", [])]
    fold_losses, epoch_curves = collect_training_curves(adapters_dir, fold_names)
    history = record_eval_history(summary, adapters_dir, force_append=record_history)
    csv_path = write_eval_csv_and_print_table(summary, fold_losses, adapters_dir)
    chart_path = generate_eval_charts(summary, fold_losses, epoch_curves, history, adapters_dir)
    if chart_path:
        print(f"[Plot] Saved evaluation chart: {chart_path}")
    print(f"[Table] Saved CSV summary table: {csv_path}")
    print(f"[History] Evaluation runs tracked: {len(history)} ({adapters_dir / 'eval_history.json'})")
    return {
        "chart_path": str(chart_path) if chart_path else None,
        "csv_path": str(csv_path),
        "history_path": str(adapters_dir / "eval_history.json"),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate LOSO LoRA adapters on CUDA and plot trends.")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--fold", type=str, default=None)
    parser.add_argument("--adapters-dir", type=Path, default=ADAPTERS_DIR)
    parser.add_argument(
        "--plot-only",
        action="store_true",
        help="Generate evaluation table & Matplotlib trend plots from existing loso_summary.json without running CUDA inference.",
    )
    args = parser.parse_args()

    adapters_dir: Path = args.adapters_dir

    if args.plot_only:
        summary = load_existing_summary(adapters_dir)
        generate_eval_outputs(summary, adapters_dir, record_history=False)
        return

    import yaml

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    fold_dirs = sorted([d for d in FOLDS_DIR.iterdir() if d.is_dir() and (d / "val.jsonl").exists()])
    if args.fold:
        fold_dirs = [d for d in fold_dirs if d.name == args.fold]

    all_results = []
    for fold_dir in fold_dirs:
        adapter_dir = adapters_dir / fold_dir.name
        if not (adapter_dir / "adapter_config.json").exists():
            print(f"[Skip] No trained adapter found at {adapter_dir}")
            continue
        res = evaluate_fold(fold_dir, adapter_dir, cfg)
        all_results.append(
            {
                "fold_name": res["fold_name"],
                "num_samples": res["num_samples"],
                "json_valid_rate": res["json_valid_rate"],
                "mean_token_f1": res["mean_token_f1"],
            }
        )

    summary = {
        "folds_evaluated": len(all_results),
        "overall_json_valid_rate": round(
            sum(r["json_valid_rate"] for r in all_results) / max(len(all_results), 1), 4
        ),
        "overall_mean_token_f1": round(
            sum(r["mean_token_f1"] for r in all_results) / max(len(all_results), 1), 4
        ),
        "per_fold": all_results,
    }
    adapters_dir.mkdir(parents=True, exist_ok=True)
    with open(adapters_dir / "loso_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    print(json.dumps(summary, indent=2))
    generate_eval_outputs(summary, adapters_dir, record_history=True)


if __name__ == "__main__":
    main()

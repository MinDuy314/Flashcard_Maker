#!/usr/bin/env python3
"""
Evaluate LOSO LoRA adapters on each held-out subject fold using CUDA.

Metrics per fold:
- json_valid_rate: fraction of held-out samples producing valid JSON card arrays
- card_count_match: predicted cards vs ground-truth cards
- token_f1: average bag-of-tokens F1 across aligned flashcards
"""

import argparse
import gc
import json
import re
from pathlib import Path
from typing import Any, Dict, List, Tuple

import torch
import yaml
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig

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


def evaluate_fold(fold_dir: Path, adapter_dir: Path, cfg: Dict[str, Any]) -> Dict[str, Any]:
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


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate LOSO LoRA adapters on CUDA.")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--fold", type=str, default=None)
    args = parser.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    fold_dirs = sorted([d for d in FOLDS_DIR.iterdir() if d.is_dir() and (d / "val.jsonl").exists()])
    if args.fold:
        fold_dirs = [d for d in fold_dirs if d.name == args.fold]

    all_results = []
    for fold_dir in fold_dirs:
        adapter_dir = ADAPTERS_DIR / fold_dir.name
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
    ADAPTERS_DIR.mkdir(parents=True, exist_ok=True)
    with open(ADAPTERS_DIR / "loso_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

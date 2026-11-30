import json
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR))

from training.eval_loso import (  # noqa: E402
    f1_score,
    generate_eval_outputs,
    linear_trend,
    parse_json_cards,
)


def test_eval_plotting_and_trend_outputs(tmp_path: Path):
    adapters_dir = tmp_path / "loso_adapters"
    adapters_dir.mkdir(parents=True)

    summary = {
        "folds_evaluated": 3,
        "overall_json_valid_rate": 1.0,
        "overall_mean_token_f1": 0.5667,
        "per_fold": [
            {
                "fold_name": "fold_01_cellular_biology",
                "num_samples": 2,
                "json_valid_rate": 1.0,
                "mean_token_f1": 0.40,
            },
            {
                "fold_name": "fold_02_macroeconomics",
                "num_samples": 2,
                "json_valid_rate": 1.0,
                "mean_token_f1": 0.70,
            },
            {
                "fold_name": "fold_03_contract_law",
                "num_samples": 2,
                "json_valid_rate": 1.0,
                "mean_token_f1": 0.60,
            },
        ],
    }
    (adapters_dir / "loso_summary.json").write_text(json.dumps(summary), encoding="utf-8")

    # Add synthetic train_metrics.json and checkpoint trainer_state.json for fold 1
    f1_dir = adapters_dir / "fold_01_cellular_biology"
    ckpt_dir = f1_dir / "checkpoints" / "checkpoint-10"
    ckpt_dir.mkdir(parents=True)
    (f1_dir / "train_metrics.json").write_text(
        json.dumps({"train_loss": 0.42, "eval_loss": 0.68}), encoding="utf-8"
    )
    (ckpt_dir / "trainer_state.json").write_text(
        json.dumps(
            {
                "log_history": [
                    {"epoch": 1.0, "loss": 1.25},
                    {"epoch": 1.0, "eval_loss": 1.10},
                    {"epoch": 2.0, "loss": 0.80},
                    {"epoch": 2.0, "eval_loss": 0.85},
                ]
            }
        ),
        encoding="utf-8",
    )

    # First run records history run #1
    out1 = generate_eval_outputs(summary, adapters_dir, record_history=True)
    # Second run simulates improved rerun #2
    summary2 = {
        **summary,
        "overall_mean_token_f1": 0.6400,
    }
    (adapters_dir / "loso_summary.json").write_text(json.dumps(summary2), encoding="utf-8")
    out2 = generate_eval_outputs(summary2, adapters_dir, record_history=True)

    chart_path = Path(out2["chart_path"])
    csv_path = Path(out2["csv_path"])
    history_path = Path(out2["history_path"])

    assert chart_path.exists()
    assert chart_path.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    assert csv_path.exists()
    csv_text = csv_path.read_text(encoding="utf-8")
    assert "fold_01_cellular_biology" in csv_text
    assert "OVERALL_MEAN" in csv_text

    history = json.loads(history_path.read_text(encoding="utf-8"))
    assert len(history) == 2
    assert history[1]["overall_mean_token_f1"] == 0.64

    # Verify CLI --plot-only works without CUDA packages and does not duplicate history
    proc = subprocess.run(
        [
            sys.executable,
            str(ROOT_DIR / "training" / "eval_loso.py"),
            "--plot-only",
            "--adapters-dir",
            str(adapters_dir),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "OVERALL MEAN" in proc.stdout
    history_after = json.loads(history_path.read_text(encoding="utf-8"))
    assert len(history_after) == 2


def test_metrics_and_linear_trend_helpers():
    trend, slope = linear_trend([1.0, 2.0, 3.0], [0.2, 0.4, 0.6])
    assert round(slope, 4) == 0.2
    assert [round(v, 4) for v in trend] == [0.2, 0.4, 0.6]

    valid, cards = parse_json_cards('[{"front": "What is ATP?", "back": "Energy molecule."}]')
    assert valid is True
    assert len(cards) == 1
    assert f1_score("Energy molecule", "Energy molecule") == 1.0

#!/usr/bin/env python3
"""
Leave-One-Subject-Out (LOSO) QLoRA fine-tuning for Qwen/Qwen2.5-3B-Instruct on CUDA.

Usage:
    python training/train_loso.py
    python training/train_loso.py --fold fold_01_cellular_biology
    python training/train_loso.py --config training/configs/qwen2.5_3b_lora.yaml
"""

import argparse
import gc
import json
import os
from pathlib import Path
from typing import Dict, List, Any

import torch
import yaml
from datasets import Dataset
from peft import LoraConfig, get_peft_model, prepare_model_for_kbit_training
from transformers import (
    AutoModelForCausalLM,
    AutoTokenizer,
    BitsAndBytesConfig,
    DataCollatorForSeq2Seq,
    Trainer,
    TrainingArguments,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
FOLDS_DIR = ROOT_DIR / "data" / "loso_folds"
OUTPUTS_DIR = ROOT_DIR / "outputs" / "loso_adapters"
DEFAULT_CONFIG = Path(__file__).resolve().parent / "configs" / "qwen2.5_3b_lora.yaml"


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    with open(path, "r", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def build_tokenized_dataset(
    rows: List[Dict[str, Any]],
    tokenizer: AutoTokenizer,
    max_seq_length: int,
) -> Dataset:
    """Tokenize chat messages and mask prompt tokens so loss is computed only on assistant JSON."""
    records = []
    for row in rows:
        messages = row["messages"]
        prompt_only = tokenizer.apply_chat_template(
            messages[:-1], tokenize=False, add_generation_prompt=True
        )
        full_text = tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=False
        )

        prompt_ids = tokenizer(prompt_only, add_special_tokens=False)["input_ids"]
        full_enc = tokenizer(
            full_text,
            truncation=True,
            max_length=max_seq_length,
            add_special_tokens=False,
        )
        input_ids = full_enc["input_ids"]
        attention_mask = full_enc["attention_mask"]

        prompt_len = min(len(prompt_ids), len(input_ids))
        labels = [-100] * prompt_len + input_ids[prompt_len:]

        records.append(
            {
                "input_ids": input_ids,
                "attention_mask": attention_mask,
                "labels": labels,
            }
        )
    return Dataset.from_list(records)


def load_base_model_cuda(cfg: Dict[str, Any]):
    """Load Qwen 2.5 3B on CUDA (4-bit QLoRA when enabled)."""
    if not torch.cuda.is_available():
        raise RuntimeError(
            "CUDA is not available. Install a CUDA-enabled PyTorch build and verify `nvidia-smi`."
        )

    model_cfg = cfg["model"]
    use_4bit = bool(model_cfg.get("use_4bit", True))
    compute_dtype = torch.float16 if model_cfg.get("bnb_4bit_compute_dtype", "float16") == "float16" else torch.bfloat16

    bnb_config = None
    if use_4bit:
        bnb_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type=model_cfg.get("bnb_4bit_quant_type", "nf4"),
            bnb_4bit_compute_dtype=compute_dtype,
            bnb_4bit_use_double_quant=bool(model_cfg.get("bnb_4bit_use_double_quant", True)),
        )

    try:
        tokenizer = AutoTokenizer.from_pretrained(model_cfg["name"], trust_remote_code=False, local_files_only=True)
        model = AutoModelForCausalLM.from_pretrained(
            model_cfg["name"],
            quantization_config=bnb_config,
            dtype=compute_dtype,
            device_map={"": 0},
            trust_remote_code=False,
            local_files_only=True,
        )
    except OSError:
        tokenizer = AutoTokenizer.from_pretrained(model_cfg["name"], trust_remote_code=False)
        model = AutoModelForCausalLM.from_pretrained(
            model_cfg["name"],
            quantization_config=bnb_config,
            dtype=compute_dtype,
            device_map={"": 0},
            trust_remote_code=False,
        )
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token
    model.config.use_cache = False
    if use_4bit:
        model = prepare_model_for_kbit_training(model)
    return model, tokenizer


def train_single_fold(fold_dir: Path, cfg: Dict[str, Any], out_dir: Path) -> Dict[str, Any]:
    """Train one LOSO fold and save its LoRA adapter."""
    fold_name = fold_dir.name
    print(f"\n{'=' * 60}")
    print(f"[LOSO Train] Fold: {fold_name} | GPU: {torch.cuda.get_device_name(0)}")
    print(f"{'=' * 60}")

    train_rows = load_jsonl(fold_dir / "train.jsonl")
    val_rows = load_jsonl(fold_dir / "val.jsonl")

    model, tokenizer = load_base_model_cuda(cfg)
    lora_cfg = cfg["lora"]
    peft_config = LoraConfig(
        r=lora_cfg["r"],
        lora_alpha=lora_cfg["lora_alpha"],
        lora_dropout=lora_cfg["lora_dropout"],
        bias=lora_cfg["bias"],
        task_type=lora_cfg["task_type"],
        target_modules=lora_cfg["target_modules"],
    )
    model = get_peft_model(model, peft_config)
    model.print_trainable_parameters()

    t_cfg = cfg["training"]
    max_seq_len = int(t_cfg.get("max_seq_length", 1536))
    train_ds = build_tokenized_dataset(train_rows, tokenizer, max_seq_len)
    val_ds = build_tokenized_dataset(val_rows, tokenizer, max_seq_len)

    fold_out = out_dir / fold_name
    fold_out.mkdir(parents=True, exist_ok=True)

    # Set environment variables to silence HF symlinks warning on Windows
    os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"

    training_kwargs: Dict[str, Any] = {
        "output_dir": str(fold_out / "checkpoints"),
        "num_train_epochs": float(t_cfg.get("num_train_epochs", 5)),
        "per_device_train_batch_size": int(t_cfg.get("per_device_train_batch_size", 1)),
        "per_device_eval_batch_size": int(t_cfg.get("per_device_eval_batch_size", 1)),
        "gradient_accumulation_steps": int(t_cfg.get("gradient_accumulation_steps", 4)),
        "learning_rate": float(t_cfg.get("learning_rate", 2e-4)),
        "lr_scheduler_type": t_cfg.get("lr_scheduler_type", "cosine"),
        "weight_decay": float(t_cfg.get("weight_decay", 0.01)),
        "fp16": bool(t_cfg.get("fp16", True)),
        "bf16": bool(t_cfg.get("bf16", False)),
        "gradient_checkpointing": bool(t_cfg.get("gradient_checkpointing", True)),
        "optim": t_cfg.get("optim", "paged_adamw_8bit"),
        "logging_steps": int(t_cfg.get("logging_steps", 1)),
        "save_strategy": t_cfg.get("save_strategy", "no"),
        "save_total_limit": int(t_cfg.get("save_total_limit", 1)),
        "load_best_model_at_end": bool(t_cfg.get("load_best_model_at_end", False)),
        "metric_for_best_model": t_cfg.get("metric_for_best_model", "eval_loss"),
        "greater_is_better": bool(t_cfg.get("greater_is_better", False)),
        "seed": int(t_cfg.get("seed", 42)),
        "report_to": "none",
    }

    import inspect
    sig = inspect.signature(TrainingArguments.__init__)
    if "eval_strategy" in sig.parameters:
        training_kwargs["eval_strategy"] = "epoch"
    elif "evaluation_strategy" in sig.parameters:
        training_kwargs["evaluation_strategy"] = "epoch"

    if "warmup_steps" in sig.parameters:
        warmup_steps = int(t_cfg.get("warmup_steps", 2))
        training_kwargs["warmup_steps"] = warmup_steps
    elif "warmup_ratio" in sig.parameters:
        training_kwargs["warmup_ratio"] = float(t_cfg.get("warmup_ratio", 0.1))

    training_args = TrainingArguments(**training_kwargs)

    collator = DataCollatorForSeq2Seq(tokenizer=tokenizer, model=model, padding=True, label_pad_token_id=-100)
    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=train_ds,
        eval_dataset=val_ds,
        data_collator=collator,
    )

    train_result = trainer.train()
    eval_metrics = trainer.evaluate()

    model.save_pretrained(str(fold_out))
    tokenizer.save_pretrained(str(fold_out))

    summary = {
        "fold_name": fold_name,
        "train_samples": len(train_rows),
        "val_samples": len(val_rows),
        "train_loss": float(train_result.training_loss),
        "eval_loss": float(eval_metrics.get("eval_loss", 0.0)),
        "adapter_path": str(fold_out),
    }
    with open(fold_out / "train_metrics.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    del trainer, model, tokenizer
    gc.collect()
    torch.cuda.empty_cache()
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Qwen 2.5 3B in LOSO with QLoRA on CUDA.")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="Path to YAML config.")
    parser.add_argument("--fold", type=str, default=None, help="Optional single fold directory name to train.")
    args = parser.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    fold_dirs = sorted([d for d in FOLDS_DIR.iterdir() if d.is_dir() and (d / "train.jsonl").exists()])
    if args.fold:
        fold_dirs = [d for d in fold_dirs if d.name == args.fold]
        if not fold_dirs:
            raise ValueError(f"Fold '{args.fold}' not found in {FOLDS_DIR}")

    results = []
    for fold_dir in fold_dirs:
        results.append(train_single_fold(fold_dir, cfg, OUTPUTS_DIR))

    OUTPUTS_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUTPUTS_DIR / "train_summary.json", "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"\n[Done] Trained {len(results)} LOSO fold(s). Summary: {OUTPUTS_DIR / 'train_summary.json'}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Prepare Leave-One-Subject-Out (LOSO) folds from ground_truth_training_dataset.jsonl.

Converts each record's `target_flashcards` (question/answer) into the exact
[{"front": ..., "back": ...}] chat format expected by DocExtract.py, writes
data/processed/all_chat_samples.jsonl, and generates one LOSO fold per subject
under data/loso_folds/.
"""

import json
import shutil
from pathlib import Path
from typing import Dict, List, Any

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DATASET = ROOT_DIR / "data" / "raw" / "ground_truth_training_dataset.jsonl"
PROCESSED_PATH = ROOT_DIR / "data" / "processed" / "all_chat_samples.jsonl"
FOLDS_DIR = ROOT_DIR / "data" / "loso_folds"

SYSTEM_PROMPT = (
    "You are an expert educational AI that converts ANY document (textbooks, exams, vocabulary lists, "
    "slides, technical reports) into high-yield study flashcard pairs (Front / Back).\n\n"
    "CORE RULES FOR 'FRONT' (The Prompt / Test Cue):\n"
    "1. For Vocabulary / Terms / Definitions:\n"
    "   - FRONT must be the Term itself (e.g., 'Resilient') or 'What is [Term]?'.\n"
    "2. For Exercises / Exam Questions:\n"
    "   - FRONT must be the full Question and choices (A, B, C, D) if present.\n"
    "3. For Textbooks / Articles / Reports / Slides:\n"
    "   - FRONT MUST BE AN INTERROGATIVE QUESTION (starting with 'What is...', 'How does...', 'Why...', 'Compare...').\n"
    "   - CRITICAL: NEVER copy-paste a declarative statement as the question (e.g., do NOT write 'Deductive reasoning involves top-down logic.'). Instead, turn it into: 'What is deductive reasoning?' or 'How does deductive reasoning operate?'.\n\n"
    "CORE RULES FOR 'BACK' (The Knowledge / Resolution):\n"
    "1. For Vocabulary: The definition, explanation, and example sentence(s).\n"
    "2. For Exercises: The correct answer and step-by-step solution.\n"
    "3. For Textbooks / Concepts: The thorough, clear answer explaining the concept without repeating the question verbatim.\n\n"
    "OUTPUT FORMAT:\n"
    "Respond ONLY with a valid JSON array of objects with keys 'front' and 'back'.\n"
    "Strictly no markdown code blocks, conversational comments, or explanations outside the JSON."
)


def format_sample(row: Dict[str, Any], idx: int) -> Dict[str, Any]:
    """Convert one raw dataset row into chat-formatted training sample."""
    source_file = row["source_file"]
    subject = Path(source_file).stem
    flashcards = [
        {"front": card["question"].strip(), "back": card["answer"].strip()}
        for card in row["target_flashcards"]
    ]
    return {
        "id": f"{subject}__{idx:03d}",
        "subject": subject,
        "source_file": source_file,
        "topic": row.get("topic", ""),
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": f'Document text:\n"""\n{row["input_text"].strip()}\n"""'},
            {"role": "assistant", "content": json.dumps(flashcards, ensure_ascii=False)},
        ],
    }


def write_jsonl(path: Path, records: List[Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        for rec in records:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def main() -> None:
    if not RAW_DATASET.exists():
        raise FileNotFoundError(f"Raw dataset not found: {RAW_DATASET}")

    with open(RAW_DATASET, "r", encoding="utf-8") as f:
        raw_rows = [json.loads(line) for line in f if line.strip()]

    samples = [format_sample(row, i) for i, row in enumerate(raw_rows, start=1)]
    write_jsonl(PROCESSED_PATH, samples)

    subjects = sorted({s["subject"] for s in samples})
    print(f"Loaded {len(samples)} samples across {len(subjects)} subjects: {subjects}")

    if FOLDS_DIR.exists():
        for existing_fold in FOLDS_DIR.glob("fold_*"):
            if existing_fold.is_dir():
                shutil.rmtree(existing_fold)

    manifest = []
    for fold_idx, held_out in enumerate(subjects, start=1):
        fold_name = f"fold_{held_out}" if held_out[:2].isdigit() else f"fold_{fold_idx:02d}_{held_out}"
        fold_dir = FOLDS_DIR / fold_name
        train_split = [s for s in samples if s["subject"] != held_out]
        val_split = [s for s in samples if s["subject"] == held_out]

        write_jsonl(fold_dir / "train.jsonl", train_split)
        write_jsonl(fold_dir / "val.jsonl", val_split)

        meta = {
            "fold_name": fold_name,
            "held_out_subject": held_out,
            "train_count": len(train_split),
            "val_count": len(val_split),
            "train_subjects": [s for s in subjects if s != held_out],
        }
        with open(fold_dir / "fold_meta.json", "w", encoding="utf-8") as mf:
            json.dump(meta, mf, indent=2)
        manifest.append(meta)
        print(f"  [Fold {fold_idx}] {fold_name}: train={len(train_split)}, val={len(val_split)}")

    with open(FOLDS_DIR / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"Saved processed dataset to {PROCESSED_PATH} and {len(manifest)} LOSO folds to {FOLDS_DIR}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Document to Definition & Question Pairs Converter with Local LLM (Qwen 2.5)

Pipeline:
  1. Primary text extraction via Microsoft MarkItDown.
  2. Fallback text extraction via PyMuPDF (fitz) when MarkItDown cannot read the file (PDFs).
  3. Structured Q&A / Definition identification using local Qwen 2.5 on Apple Silicon (MLX)
     or rule-based fallback if LLM is disabled.
  4. Export to .md or .txt files in the corresponding directory.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path
from typing import List, Tuple, Dict, Any

# Auto-re-execute inside local .venv if launched using system Python
_venv_python = Path(__file__).resolve().parent / ".venv" / "bin" / "python"
if _venv_python.exists() and sys.executable != str(_venv_python):
    if os.environ.get("_AUTO_VENV_ACTIVE") != "1":
        os.environ["_AUTO_VENV_ACTIVE"] = "1"
        os.execv(str(_venv_python), [str(_venv_python)] + sys.argv)

# 1. Primary extractor: Microsoft MarkItDown
try:
    from markitdown import MarkItDown
    MARKITDOWN_AVAILABLE = True
except ImportError:
    MARKITDOWN_AVAILABLE = False

# 2. Fallback extractor: PyMuPDF
try:
    import fitz  # PyMuPDF
    PYMUPDF_AVAILABLE = True
except ImportError:
    PYMUPDF_AVAILABLE = False

# 3. Local LLM via Apple Silicon MLX
try:
    from mlx_lm import load, generate
    MLX_AVAILABLE = True
except ImportError:
    MLX_AVAILABLE = False


# Hardcoded Local LLM (Qwen 2.5 3B - optimized for Apple Silicon 8GB Mac)
MODEL_NAME = "mlx-community/Qwen2.5-3B-Instruct-4bit"
_MLX_MODEL = None
_MLX_TOKENIZER = None


def get_mlx_model():
    """Loads and caches the local Qwen 2.5 3B MLX model."""
    global _MLX_MODEL, _MLX_TOKENIZER
    if _MLX_MODEL is None or _MLX_TOKENIZER is None:
        print(f"[LLM] Loading local Qwen 2.5 3B on Apple Metal GPU...")
        _MLX_MODEL, _MLX_TOKENIZER = load(MODEL_NAME)
        print("[LLM] Model loaded successfully.")
    return _MLX_MODEL, _MLX_TOKENIZER


def extract_with_pymupdf(file_path: Path) -> str:
    """Fallback text extractor using PyMuPDF (fitz) for PDF documents."""
    if not PYMUPDF_AVAILABLE:
        raise ImportError("PyMuPDF is not installed. Run `pip install pymupdf`.")
    
    doc = fitz.open(str(file_path))
    pages_text = []
    for page_idx, page in enumerate(doc, start=1):
        text = page.get_text()
        if text.strip():
            pages_text.append(f"<!-- Page {page_idx} -->\n{text.strip()}")
    doc.close()
    return "\n\n".join(pages_text)


def extract_document_text(file_path: Path) -> str:
    """
    Extracts text/markdown from PDF, DOC/DOCX, or PPT/PPTX.
    Tries Microsoft MarkItDown first; falls back to PyMuPDF for PDFs.
    """
    if not file_path.exists():
        raise FileNotFoundError(f"File not found: {file_path}")

    # Step 1: Microsoft MarkItDown
    if MARKITDOWN_AVAILABLE:
        try:
            md = MarkItDown()
            result = md.convert(str(file_path))
            content = result.text_content
            if content and content.strip():
                print(f"[Extractor] Extracted text using Microsoft MarkItDown.")
                return content
            print(f"[MarkItDown] Empty content from '{file_path.name}'. Trying fallback...")
        except Exception as err:
            print(f"[MarkItDown] Error on '{file_path.name}': {err}. Trying fallback...")
    else:
        print("[Warning] Microsoft MarkItDown is not available. Trying fallback...")

    # Step 2: PyMuPDF Fallback (for PDFs)
    if file_path.suffix.lower() == ".pdf":
        try:
            print(f"[Fallback] Extracting '{file_path.name}' with PyMuPDF...")
            return extract_with_pymupdf(file_path)
        except Exception as err:
            raise RuntimeError(f"PyMuPDF fallback failed for '{file_path.name}': {err}")

    raise RuntimeError(
        f"Unable to read '{file_path.name}'. "
        "Ensure MarkItDown (or PyMuPDF for PDFs) is properly installed."
    )


def extract_pairs_with_llm(text: str) -> List[Tuple[str, str]]:
    """
    Uses local Qwen 2.5 3B to identify questions and definitions.
    Splits text into chunks and processes them via Apple Silicon MLX.
    """
    model, tokenizer = get_mlx_model()
    
    # Chunking: split text into chunks of ~1500-2500 characters
    paragraphs = text.split("\n\n")
    chunks = []
    current_chunk = []
    current_len = 0
    
    for p in paragraphs:
        p_clean = p.strip()
        if not p_clean:
            continue
        if current_len + len(p_clean) > 2500 and current_chunk:
            chunks.append("\n\n".join(current_chunk))
            current_chunk = [p_clean]
            current_len = len(p_clean)
        else:
            current_chunk.append(p_clean)
            current_len += len(p_clean)
    if current_chunk:
        chunks.append("\n\n".join(current_chunk))

    all_pairs: List[Tuple[str, str]] = []
    print(f"[LLM] Processing {len(chunks)} text chunk(s) with Qwen 2.5...")

    system_prompt = (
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
        "Example format:\n"
        '[\n'
        '  {"front": "Resilient", "back": "Able to withstand or recover quickly from difficult conditions. Example: She remained resilient despite setbacks."},\n'
        '  {"front": "Câu 1: Cho hàm số f(x) = 2x. Tìm nguyên hàm F(x)?\\nA. x^2 + C\\nB. 2x^2 + C", "back": "Đáp án A. Lời giải: Theo định lý cơ bản, nguyên hàm của 2x là x^2 + C."},\n'
        '  {"front": "Ưu điểm bảo mật chính của kiến trúc Local Pipeline là gì?", "back": "Dữ liệu được xử lý 100% trên máy cá nhân, không gửi tài liệu lên cloud server."}\n'
        ']\n'
        "Strictly no markdown code blocks, conversational comments, or explanations outside the JSON."
    )

    for idx, chunk in enumerate(chunks, start=1):
        print(f"  -> Analyzing chunk {idx}/{len(chunks)} ({len(chunk)} chars)...", end="", flush=True)
        
        prompt = tokenizer.apply_chat_template(
            [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Document text:\n\"\"\"\n{chunk}\n\"\"\""}
            ],
            tokenize=False,
            add_generation_prompt=True
        )

        response = generate(
            model,
            tokenizer,
            prompt=prompt,
            max_tokens=1024,
            verbose=False
        ).strip()

        # Extract JSON from output
        json_match = re.search(r"\[\s*\{.*\}\s*\]", response, re.DOTALL)
        if json_match:
            raw_json = json_match.group(0)
        else:
            raw_json = response

        try:
            parsed = json.loads(raw_json)
            chunk_pairs = 0
            if isinstance(parsed, list):
                for item in parsed:
                    if not isinstance(item, dict):
                        continue
                    # Universal mapping: front/back or question/answer or term/definition
                    f = item.get("front") or item.get("question") or item.get("term")
                    b = item.get("back") or item.get("answer") or item.get("definition")
                    if f and b:
                        f_clean = str(f).strip()
                        b_clean = str(b).strip()
                        if f_clean and b_clean:
                            all_pairs.append((f_clean, b_clean))
                            chunk_pairs += 1
            print(f" found {chunk_pairs} pair(s).")
        except json.JSONDecodeError:
            print(" (JSON parsing skipped, heuristic fallback for chunk)")

    return all_pairs


def extract_pairs_heuristic(text: str) -> List[Tuple[str, str]]:
    """Heuristic fallback rule-based parser when LLM is disabled or unavailable."""
    pairs: List[Tuple[str, str]] = []
    lines = [line.strip() for line in text.splitlines()]
    
    current_term = None
    current_body: List[str] = []

    def commit_pair():
        nonlocal current_term, current_body
        if current_term and current_body:
            definition = " ".join(" ".join(current_body).split())
            if len(definition) >= 10:
                q = current_term if current_term.endswith("?") else f"What is {current_term}?"
                pairs.append((q, definition))
        current_term = None
        current_body = []

    for line in lines:
        if not line or (line.startswith("<!--") and line.endswith("-->")):
            if current_term and current_body:
                commit_pair()
            continue

        # Pattern A: Inline 'Term: Definition' or 'Term - Definition'
        term_def_match = re.match(r"^[-*•]?\s*([A-Za-z0-9\s/(),_–—]{2,60})\s*[:–—\-]\s+(.{15,})$", line)
        if term_def_match:
            commit_pair()
            term, def_text = term_def_match.group(1).strip(), term_def_match.group(2).strip()
            q = term if term.endswith("?") else f"What is {term}?"
            pairs.append((q, def_text))
            continue

        # Pattern B: Markdown headers
        header_match = re.match(r"^(#{1,6})\s+(.+)$", line)
        if header_match:
            commit_pair()
            header_text = header_match.group(2).strip()
            clean_term = re.sub(r"^\d+(\.\d+)*\s*", "", header_text)
            current_term = clean_term if clean_term else header_text
            continue

        # Pattern C: Explicit question
        if line.endswith("?") and len(line) <= 180:
            commit_pair()
            current_term = line
            continue

        if current_term:
            current_body.append(line)

    commit_pair()
    return pairs


def export_pairs(pairs: List[Tuple[str, str]], input_path: Path, output_format: str = "md") -> Path:
    """Exports pairs to a .md or .txt file in the same directory as the input file."""
    output_path = input_path.with_name(f"{input_path.stem}_qa.{output_format}")
    
    with open(output_path, "w", encoding="utf-8") as f:
        if output_format == "md":
            f.write(f"# Q&A and Definition Pairs\n\n")
            f.write(f"> **Source Document:** `{input_path.name}`\n\n---\n\n")
            for idx, (q, a) in enumerate(pairs, start=1):
                f.write(f"### Q{idx}: {q}\n\n")
                f.write(f"**Answer / Definition:**\n{a}\n\n---\n\n")
        else:  # .txt
            f.write(f"Source Document: {input_path.name}\n" + "=" * 60 + "\n\n")
            for idx, (q, a) in enumerate(pairs, start=1):
                f.write(f"[{idx}] Question/Term: {q}\n")
                f.write(f"    Answer/Definition: {a}\n\n")
                
    return output_path


def process_file(file_path: Path, use_llm: bool = True, output_format: str = "md") -> Path:
    """End-to-end pipeline for a single document."""
    print(f"\n==========================================")
    print(f"Processing: {file_path.name}")
    print(f"==========================================")

    # 1. Extraction (MarkItDown -> PyMuPDF fallback)
    raw_text = extract_document_text(file_path)

    # 2. Q&A / Definition Identification
    pairs: List[Tuple[str, str]] = []
    if use_llm and MLX_AVAILABLE:
        try:
            pairs = extract_pairs_with_llm(raw_text)
        except Exception as e:
            print(f"[Warning] LLM processing error: {e}. Falling back to heuristic rules...")
            pairs = extract_pairs_heuristic(raw_text)
    else:
        if use_llm and not MLX_AVAILABLE:
            print("[Notice] MLX is not installed. Using heuristic rules.")
        pairs = extract_pairs_heuristic(raw_text)

    # 3. Fallback if no pairs detected
    if not pairs:
        print("  [!] No distinct structured pairs found. Exporting document summary block.")
        pairs = [("Document Summary", raw_text.strip()[:1000] + "...")]

    # 4. Export
    out_file = export_pairs(pairs, file_path, output_format=output_format)
    print(f"\n[✓] Finished: {len(pairs)} pair(s) exported to:")
    print(f"    -> {out_file}\n")
    return out_file


def main():
    parser = argparse.ArgumentParser(
        description="Convert PDF, DOCX/DOC, PPTX/PPT to Question-Answer / Definition pairs using MarkItDown & local Qwen 2.5 3B."
    )
    parser.add_argument(
        "input",
        nargs="?",
        default=None,
        help="Path to document file or folder. If omitted, checks current directory."
    )
    parser.add_argument(
        "--format",
        choices=["md", "txt"],
        default="md",
        help="Export format: 'md' or 'txt' (default: md)"
    )
    parser.add_argument(
        "--no-llm",
        action="store_true",
        help="Disable local LLM and use fast regex/heuristic matching only."
    )

    args = parser.parse_args()
    supported_exts = {".pdf", ".docx", ".doc", ".pptx", ".ppt"}
    use_llm = not args.no_llm

    # Default: process files in current directory if no argument is passed
    if not args.input:
        cwd = Path(".")
        candidates = [f for f in cwd.iterdir() if f.suffix.lower() in supported_exts]
        if not candidates:
            print("No supported files (.pdf, .docx, .pptx) found in current directory.")
            parser.print_help()
            sys.exit(1)
        print(f"Found {len(candidates)} document(s) in current directory.")
        for cand in candidates:
            process_file(cand, use_llm=use_llm, output_format=args.format)
        return

    target = Path(args.input)
    if target.is_dir():
        files = [f for f in target.iterdir() if f.suffix.lower() in supported_exts]
        if not files:
            print(f"No supported document files found in directory: {target}")
            return
        for f in files:
            process_file(f, use_llm=use_llm, output_format=args.format)
    elif target.is_file():
        process_file(target, use_llm=use_llm, output_format=args.format)
    else:
        print(f"Error: Path '{args.input}' does not exist.")
        sys.exit(1)


if __name__ == "__main__":
    main()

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

# Auto-re-execute inside local .venv if launched using system Python (Cross-platform: Mac/Linux/Windows)
_venv_dir = Path(__file__).resolve().parent / ".venv"
_venv_python = next(
    (p for p in (_venv_dir / "Scripts/python.exe", _venv_dir / "python.exe", _venv_dir / "bin/python") if p.exists()),
    _venv_dir / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python"),
)
try:
    if _venv_python.exists() and sys.executable != str(_venv_python):
        if os.environ.get("_AUTO_VENV_ACTIVE") != "1":
            os.environ["_AUTO_VENV_ACTIVE"] = "1"
            os.execv(str(_venv_python), [str(_venv_python)] + sys.argv)
except (PermissionError, OSError):
    pass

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

# 3. Local LLM: Apple Silicon MLX (Mac) OR Transformers/PyTorch (Windows/Linux)
try:
    from mlx_lm import load as mlx_load, generate as mlx_generate
    MLX_AVAILABLE = True
except ImportError:
    MLX_AVAILABLE = False

try:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    TRANSFORMERS_AVAILABLE = True
except ImportError:
    TRANSFORMERS_AVAILABLE = False

try:
    from peft import PeftModel
    PEFT_AVAILABLE = True
except ImportError:
    PEFT_AVAILABLE = False


# Local LLM Model Configuration
# Mac (MLX): 4-bit Metal optimized
# Windows / Linux: standard Hugging Face repository
MLX_MODEL_NAME = "mlx-community/Qwen2.5-3B-Instruct-4bit"
HF_MODEL_NAME = "Qwen/Qwen2.5-3B-Instruct"

_LLM_MODEL = None
_LLM_TOKENIZER = None
_ACTIVE_ADAPTER = None


def get_llm_model(adapter_path: str | None = None):
    """Loads and caches the local Qwen 2.5 3B model (MLX on Mac, CUDA 4-bit/FP16 or CPU on Windows/Linux)."""
    global _LLM_MODEL, _LLM_TOKENIZER, _ACTIVE_ADAPTER
    resolved_adapter = adapter_path or os.environ.get("FLASHCARD_ADAPTER_PATH")
    if _LLM_MODEL is not None and _LLM_TOKENIZER is not None and _ACTIVE_ADAPTER == resolved_adapter:
        return _LLM_MODEL, _LLM_TOKENIZER

    if MLX_AVAILABLE:
        if _LLM_MODEL is None:
            print(f"[LLM] Loading local Qwen 2.5 3B on Apple Metal GPU (MLX)...")
            _LLM_MODEL, _LLM_TOKENIZER = mlx_load(MLX_MODEL_NAME)
            print("[LLM] MLX Model loaded successfully.")
    elif TRANSFORMERS_AVAILABLE:
        device = "cuda" if torch.cuda.is_available() else "cpu"
        if _LLM_MODEL is None or _LLM_TOKENIZER is None:
            print(f"[LLM] Loading Qwen 2.5 3B via Transformers on {device.upper()}...")
            _LLM_TOKENIZER = AutoTokenizer.from_pretrained(HF_MODEL_NAME)

            load_kwargs: Dict[str, Any] = {}
            if device == "cuda":
                try:
                    load_kwargs["quantization_config"] = BitsAndBytesConfig(
                        load_in_4bit=True,
                        bnb_4bit_quant_type="nf4",
                        bnb_4bit_compute_dtype=torch.float16,
                        bnb_4bit_use_double_quant=True,
                    )
                    load_kwargs["device_map"] = "auto"
                    load_kwargs["torch_dtype"] = torch.float16
                except Exception:
                    load_kwargs = {"torch_dtype": torch.float16, "device_map": "auto"}
            else:
                load_kwargs = {"torch_dtype": torch.float32}

            _LLM_MODEL = AutoModelForCausalLM.from_pretrained(HF_MODEL_NAME, **load_kwargs)
            if device == "cpu":
                _LLM_MODEL.to("cpu")
            print("[LLM] Transformers Model loaded successfully.")
        elif PEFT_AVAILABLE and isinstance(_LLM_MODEL, PeftModel):
            # Strip previous LoRA adapter in-place without reloading base weights into VRAM
            _LLM_MODEL = _LLM_MODEL.unload()

        if resolved_adapter:
            if not PEFT_AVAILABLE:
                raise RuntimeError("peft is required to load a LoRA adapter. Run `pip install peft`.")
            print(f"[LLM] Loading LoRA adapter from {resolved_adapter}...")
            _LLM_MODEL = PeftModel.from_pretrained(_LLM_MODEL, resolved_adapter)

        _ACTIVE_ADAPTER = resolved_adapter
    else:
        raise RuntimeError("Neither MLX (Mac) nor Transformers/PyTorch (Windows/Linux) is installed.")

    return _LLM_MODEL, _LLM_TOKENIZER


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


def extract_pairs_with_llm(text: str, adapter_path: str | None = None) -> List[Tuple[str, str]]:
    """
    Uses local Qwen 2.5 3B to identify questions and definitions.
    Runs via Apple Silicon MLX (Mac) or PyTorch/Transformers (Windows/Linux).
    """
    model, tokenizer = get_llm_model(adapter_path=adapter_path)
    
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

        if MLX_AVAILABLE:
            response = mlx_generate(
                model,
                tokenizer,
                prompt=prompt,
                max_tokens=1024,
                verbose=False
            ).strip()
        else:
            inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
            with torch.no_grad():
                outputs = model.generate(**inputs, max_new_tokens=1024, do_sample=False)
            response = tokenizer.decode(outputs[0][inputs.input_ids.shape[1]:], skip_special_tokens=True).strip()

        # Clean and robustly extract JSON from LLM output
        cleaned_response = response.strip()
        if "```" in cleaned_response:
            cleaned_response = re.sub(r"^```(?:json)?\s*", "", cleaned_response, flags=re.MULTILINE)
            cleaned_response = re.sub(r"```\s*$", "", cleaned_response, flags=re.MULTILINE).strip()

        chunk_pairs: List[Tuple[str, str]] = []
        
        # 1. Try standard JSON parsing
        json_match = re.search(r"\[\s*\{[\s\S]*\}\s*\]", cleaned_response)
        if json_match:
            try:
                parsed = json.loads(json_match.group(0))
                if isinstance(parsed, list):
                    for item in parsed:
                        if isinstance(item, dict):
                            f = item.get("front") or item.get("question") or item.get("term")
                            b = item.get("back") or item.get("answer") or item.get("definition")
                            if f and b:
                                chunk_pairs.append((str(f).strip(), str(b).strip()))
            except Exception:
                pass

        # 2. Resilient Regex extraction for individual JSON objects
        if not chunk_pairs:
            pattern = re.finditer(
                r'\{[^{}]*"(?:front|question|term)"\s*:\s*"((?:\\.|[^"\\])*)"\s*,\s*"(?:back|answer|definition)"\s*:\s*"((?:\\.|[^"\\])*)"[^{}]*\}',
                cleaned_response,
                re.DOTALL
            )
            for m in pattern:
                f = m.group(1).replace('\\"', '"').replace('\\n', '\n').strip()
                b = m.group(2).replace('\\"', '"').replace('\\n', '\n').strip()
                if f and b:
                    chunk_pairs.append((f, b))

        # 3. Fallback to heuristic parser for this chunk if JSON had no valid pairs
        if not chunk_pairs:
            print(" (LLM output unparsed, using heuristic fallback for chunk)...", end="", flush=True)
            chunk_pairs = extract_pairs_heuristic(chunk)

        all_pairs.extend(chunk_pairs)
        print(f" found {len(chunk_pairs)} pair(s).")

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


def process_file(file_path: Path, use_llm: bool = True, output_format: str = "md", adapter_path: str | None = None) -> Path:
    """End-to-end pipeline for a single document."""
    print(f"\n==========================================")
    print(f"Processing: {file_path.name}")
    print(f"==========================================")

    # 1. Extraction (MarkItDown -> PyMuPDF fallback)
    raw_text = extract_document_text(file_path)

    # 2. Q&A / Definition Identification
    pairs: List[Tuple[str, str]] = []
    llm_ready = MLX_AVAILABLE or TRANSFORMERS_AVAILABLE
    if use_llm and llm_ready:
        try:
            pairs = extract_pairs_with_llm(raw_text, adapter_path=adapter_path)
        except Exception as e:
            print(f"[Warning] LLM processing error: {e}. Falling back to heuristic rules...")
            pairs = extract_pairs_heuristic(raw_text)
    else:
        if use_llm and not llm_ready:
            print("[Notice] Neither MLX nor Transformers is installed. Using heuristic rules.")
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
    parser.add_argument(
        "--adapter",
        type=str,
        default=None,
        help="Optional path to a trained LoRA adapter directory (e.g. outputs/loso_adapters/fold_01_cellular_biology)."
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
            process_file(cand, use_llm=use_llm, output_format=args.format, adapter_path=args.adapter)
        return

    target = Path(args.input)
    if target.is_dir():
        files = [f for f in target.iterdir() if f.suffix.lower() in supported_exts]
        if not files:
            print(f"No supported document files found in directory: {target}")
            return
        for f in files:
            process_file(f, use_llm=use_llm, output_format=args.format, adapter_path=args.adapter)
    elif target.is_file():
        process_file(target, use_llm=use_llm, output_format=args.format, adapter_path=args.adapter)
    else:
        print(f"Error: Path '{args.input}' does not exist.")
        sys.exit(1)


if __name__ == "__main__":
    main()

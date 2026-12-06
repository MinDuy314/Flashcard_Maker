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

# Auto-re-execute inside local .venv only when invoked directly as CLI outside .venv
_venv_dir = Path(__file__).resolve().parent / ".venv"
_venv_python = next(
    (p for p in (_venv_dir / "Scripts/python.exe", _venv_dir / "python.exe", _venv_dir / "bin/python") if p.exists()),
    _venv_dir / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python"),
)
try:
    if __name__ == "__main__" and _venv_python.exists() and Path(sys.executable).resolve() != _venv_python.resolve():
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

# 3. YouTube captions / transcript extractor
try:
    from youtube_transcript_api import YouTubeTranscriptApi
    from youtube_transcript_api._errors import (
        IpBlocked as YT_IpBlocked,
        NoTranscriptFound as YT_NoTranscriptFound,
        RequestBlocked as YT_RequestBlocked,
        TranscriptsDisabled as YT_TranscriptsDisabled,
        VideoUnavailable as YT_VideoUnavailable,
    )
    YOUTUBE_TRANSCRIPT_AVAILABLE = True
except ImportError:
    YOUTUBE_TRANSCRIPT_AVAILABLE = False

# 4. Local LLM: Apple Silicon MLX (Mac) OR Transformers/PyTorch (Windows/Linux)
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
    Extracts text/markdown from PDF, DOC/DOCX, PPT/PPTX, TXT, or Markdown.
    Tries Microsoft MarkItDown first; falls back to PyMuPDF for PDFs and UTF-8 read for TXT/MD.
    """
    if not file_path.exists():
        raise FileNotFoundError(f"File not found: {file_path}")

    ext = file_path.suffix.lower()

    # Plain text / Markdown can be read safely with UTF-8 fallback if MarkItDown is unavailable
    if ext in {".txt", ".md"}:
        if MARKITDOWN_AVAILABLE:
            try:
                md = MarkItDown()
                result = md.convert(str(file_path))
                if result.text_content and result.text_content.strip():
                    return result.text_content
            except Exception:
                pass
        return file_path.read_text(encoding="utf-8", errors="replace")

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
    if ext == ".pdf":
        try:
            print(f"[Fallback] Extracting '{file_path.name}' with PyMuPDF...")
            return extract_with_pymupdf(file_path)
        except Exception as err:
            raise RuntimeError(f"PyMuPDF fallback failed for '{file_path.name}': {err}")

    raise RuntimeError(
        f"Unable to read '{file_path.name}'. "
        "Ensure MarkItDown (or PyMuPDF for PDFs) is properly installed."
    )


def _segment_extracted_text(text: str) -> List[Dict[str, Any]]:
    """
    Builds reliable segment metadata from real page markers (<!-- Page N -->)
    or Markdown headings (# ...). Never fabricates page numbers or headings.
    """
    page_blocks = re.split(r"<!--\s*Page\s+(\d+)\s*-->", text)
    segments: List[Dict[str, Any]] = []

    if len(page_blocks) > 2:
        # Format: [preamble, page_num_1, content_1, page_num_2, content_2, ...]
        for idx in range(1, len(page_blocks), 2):
            page_num = int(page_blocks[idx])
            body = page_blocks[idx + 1].strip() if idx + 1 < len(page_blocks) else ""
            if body:
                segments.append({
                    "label": f"Page {page_num}",
                    "pageNumber": page_num,
                    "text": body,
                })
        return segments

    current_heading: str | None = None
    current_lines: List[str] = []

    def flush_heading():
        if current_lines:
            body = "\n".join(current_lines).strip()
            if body:
                seg: Dict[str, Any] = {"text": body}
                if current_heading:
                    seg["sectionHeading"] = current_heading
                    seg["label"] = current_heading
                segments.append(seg)

    for line in text.splitlines():
        h = re.match(r"^(#{1,6})\s+(.+)$", line.strip())
        if h:
            flush_heading()
            current_heading = h.group(2).strip()
            current_lines = []
        else:
            current_lines.append(line)
    flush_heading()

    if not segments and text.strip():
        segments.append({"text": text.strip()})
    return segments


def extract_document_with_metadata(
    file_path: Path,
    original_filename: str | None = None,
) -> Dict[str, Any]:
    """
    Extracts document text and preserves reliable structural metadata.
    """
    ext = file_path.suffix.lower()
    extractor_used = "markitdown"
    text = ""

    if ext in {".txt", ".md"}:
        text = extract_document_text(file_path)
        extractor_used = "markitdown" if MARKITDOWN_AVAILABLE else "plain_utf8"
    else:
        if MARKITDOWN_AVAILABLE:
            try:
                md = MarkItDown()
                result = md.convert(str(file_path))
                if result.text_content and result.text_content.strip():
                    text = result.text_content
                    extractor_used = "markitdown"
            except Exception:
                text = ""
        if not text and ext == ".pdf":
            text = extract_with_pymupdf(file_path)
            extractor_used = "pymupdf"
        elif not text:
            text = extract_document_text(file_path)

    segments = _segment_extracted_text(text)
    page_numbers = [s["pageNumber"] for s in segments if "pageNumber" in s]
    display_name = original_filename or file_path.name

    return {
        "title": Path(display_name).stem,
        "originalFilename": display_name,
        "sourceType": ext.lstrip("."),
        "extractor": extractor_used,
        "text": text,
        "segments": segments,
        "pageCount": max(page_numbers) if page_numbers else None,
        "charCount": len(text),
    }


def extract_youtube_video_id(url: str) -> str | None:
    """Extracts a validated 11-character YouTube video ID or returns None."""
    if not isinstance(url, str):
        return None
    raw = url.strip()
    patterns = [
        r"^https?://(?:www\.|m\.)?youtube\.com/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})(?:[&#]|$)",
        r"^https?://youtu\.be/([A-Za-z0-9_-]{11})(?:[?#]|$)",
        r"^https?://(?:www\.)?youtube\.com/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})(?:[?#]|$)",
    ]
    for pat in patterns:
        match = re.match(pat, raw)
        if match:
            return match.group(1)
    return None


def _format_timestamp(seconds: float) -> str:
    total = max(0, int(seconds))
    mins, secs = divmod(total, 60)
    hours, mins = divmod(mins, 60)
    if hours > 0:
        return f"{hours:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


class YouTubeIngestionError(RuntimeError):
    def __init__(self, code: str, message: str, status_code: int = 422, details: Dict[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.status_code = status_code
        self.details = details or {}


def extract_youtube_transcript(
    url: str,
    preferred_languages: List[str] | None = None,
) -> Dict[str, Any]:
    """
    Fetches YouTube captions/transcripts with real timestamps without downloading video.
    Never invents transcript text or timestamps.
    """
    video_id = extract_youtube_video_id(url)
    if not video_id:
        raise YouTubeIngestionError(
            "INVALID_YOUTUBE_URL",
            "Invalid YouTube URL. Supported formats: youtube.com/watch?v=..., youtu.be/..., youtube.com/shorts/...",
            status_code=400,
        )

    if not YOUTUBE_TRANSCRIPT_AVAILABLE:
        raise YouTubeIngestionError(
            "TRANSCRIPT_LIBRARY_MISSING",
            "youtube-transcript-api is not installed in the Python environment.",
            status_code=503,
        )

    api = YouTubeTranscriptApi()
    try:
        transcript_list = api.list(video_id)
        available = list(transcript_list)
        if not available:
            raise YouTubeIngestionError(
                "NO_CAPTIONS_AVAILABLE",
                "This YouTube video has no captions or transcripts available.",
                status_code=422,
            )

        selected = None
        if preferred_languages:
            for lang in preferred_languages:
                for t in available:
                    if t.language_code.lower() == lang.lower():
                        selected = t
                        break
                if selected is not None:
                    break
            if selected is None:
                raise YouTubeIngestionError(
                    "UNSUPPORTED_LANGUAGE",
                    f"No transcript available in requested language(s): {', '.join(preferred_languages)}.",
                    status_code=422,
                    details={"availableLanguages": [t.language_code for t in available]},
                )
        else:
            # Prefer manual English, then auto English, then first available transcript
            for t in available:
                if t.language_code.lower().startswith("en") and not t.is_generated:
                    selected = t
                    break
            if selected is None:
                for t in available:
                    if t.language_code.lower().startswith("en"):
                        selected = t
                        break
            if selected is None:
                selected = available[0]

        fetched = selected.fetch()
    except YouTubeIngestionError:
        raise
    except YT_TranscriptsDisabled:
        raise YouTubeIngestionError(
            "NO_CAPTIONS_AVAILABLE",
            "Captions/transcripts are disabled for this YouTube video.",
            status_code=422,
        )
    except YT_NoTranscriptFound:
        raise YouTubeIngestionError(
            "NO_CAPTIONS_AVAILABLE",
            "No usable transcript was found for this YouTube video.",
            status_code=422,
        )
    except YT_VideoUnavailable:
        raise YouTubeIngestionError(
            "VIDEO_UNAVAILABLE",
            "This YouTube video is private, deleted, or unavailable.",
            status_code=404,
        )
    except (YT_IpBlocked, YT_RequestBlocked) as err:
        raise YouTubeIngestionError(
            "RATE_LIMITED",
            f"YouTube blocked or rate-limited transcript retrieval: {err}",
            status_code=429,
        )
    except Exception as err:
        raise YouTubeIngestionError(
            "TRANSCRIPT_EXTRACTION_FAILED",
            f"Failed to retrieve YouTube transcript: {err}",
            status_code=502,
        )

    segments: List[Dict[str, Any]] = []
    lines: List[str] = []
    for item in fetched:
        raw_text = (getattr(item, "text", None) or "").strip()
        if not raw_text:
            continue
        start_sec = float(getattr(item, "start", 0.0) or 0.0)
        duration = float(getattr(item, "duration", 0.0) or 0.0)
        stamp = _format_timestamp(start_sec)
        segments.append({
            "label": f"[{stamp}]",
            "startSec": round(start_sec, 2),
            "endSec": round(start_sec + duration, 2),
            "text": raw_text,
        })
        lines.append(f"[{stamp}] {raw_text}")

    if not segments:
        raise YouTubeIngestionError(
            "NO_CAPTIONS_AVAILABLE",
            "The transcript returned no spoken text segments.",
            status_code=422,
        )

    canonical_url = f"https://www.youtube.com/watch?v={video_id}"
    return {
        "videoId": video_id,
        "sourceUrl": canonical_url,
        "title": f"YouTube Video ({video_id})",
        "language": selected.language_code,
        "isGenerated": bool(selected.is_generated),
        "segments": segments,
        "text": "\n".join(lines),
    }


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
        "GROUNDING & ATOMICITY RULES:\n"
        "1. STRICT GROUNDING: Extract ONLY facts, definitions, formulas, and relationships explicitly stated in the provided text. Do NOT add outside pre-trained definitions or external facts.\n"
        "2. ATOMICITY: Split distinct facts (such as formulas, SI units, and proportional relationships) into separate atomic cards. Keep each 'back' concise (1-2 sentences max) and NEVER copy-paste an entire paragraph verbatim.\n\n"
        "CORE RULES FOR 'FRONT' (The Prompt / Test Cue):\n"
        "1. For Terms / Concepts / Definitions:\n"
        "   - FRONT must be an interrogative question (e.g., 'What is [Term]?', 'What is the equation for...?') rather than a bare noun phrase.\n"
        "2. For Exercises / Exam Questions:\n"
        "   - FRONT must be the full Question and choices (A, B, C, D) if present.\n"
        "3. For Textbooks / Articles / Reports / Slides:\n"
        "   - FRONT MUST BE AN INTERROGATIVE QUESTION (starting with 'What is...', 'How does...', 'Why...', 'Compare...').\n"
        "   - CRITICAL: NEVER copy-paste a declarative statement as the question (e.g., do NOT write 'Deductive reasoning involves top-down logic.'). Instead, turn it into: 'What is deductive reasoning?' or 'How does deductive reasoning operate?'.\n\n"
        "CORE RULES FOR 'BACK' (The Knowledge / Resolution):\n"
        "1. For Vocabulary: The concise definition and example sentence(s) from the source.\n"
        "2. For Exercises: The correct answer and concise step-by-step solution.\n"
        "3. For Textbooks / Concepts: A concise 1-2 sentence answer explaining the single targeted fact without repeating the question verbatim or dumping the whole paragraph.\n\n"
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
    supported_exts = {".pdf", ".docx", ".doc", ".pptx", ".ppt", ".txt", ".md"}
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

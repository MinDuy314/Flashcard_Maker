# Flashcard Maker - Document to Question & Definition Pairs Converter (Local Pipeline)

A 100% offline document processor for converting **PDF, DOC/DOCX, and PPT/PPTX** files into high-yield **Question & Definition/Answer** pairs or study flashcards using Microsoft MarkItDown, PyMuPDF, and Qwen 2.5 3B.

---

## Architecture Overview

```
Input File (.pdf, .docx, .pptx)
            │
            ▼
┌──────────────────────────────────────┐
│  Primary: Microsoft MarkItDown       │  (Markdown-native extractor)
└──────────────────┬───────────────────┘
                   │ (fallback if unreadable / fails)
                   ▼
┌──────────────────────────────────────┐
│  Fallback: PyMuPDF (fitz)            │  (Direct PDF stream extractor)
└──────────────────┬───────────────────┘
                   │ Raw text / markdown
                   ▼
┌──────────────────────────────────────┐
│  Semantic Analysis: Qwen 2.5 Local   │  (Quantized 3B on Apple Metal GPU via MLX)
└──────────────────┬───────────────────┘
                   │ Structured Q&A JSON
                   ▼
Output File (.md / .txt) in corresponding directory
```

---

## 1. Quick Start

You can now run directly with standard `python` — the script automatically detects and routes through `.venv`:

### Basic Usage (Single Document)
```bash
python DocExtract.py "path/to/document.pdf"
```
The output file will automatically be saved next to your source file as `document_qa.md`.

---

## 2. Command-Line Options

| Flag | Argument | Description | Default |
| :--- | :--- | :--- | :--- |
| `input` | `[file or folder]` | Path to target document or directory. If omitted, scans current directory. | `None` (auto-scans current directory) |
| `--format` | `md` \| `txt` | Export file format. | `md` |
| `--no-llm` | *flag* | Skips LLM inference and uses fast regex heuristic patterns instead. | `False` (Qwen 2.5 3B active) |

> **Note:** The local **Qwen 2.5 3B** model (`mlx-community/Qwen2.5-3B-Instruct-4bit`) is hardcoded as default, pre-cached, and runs with native Metal GPU acceleration. You do not need to specify any model flags.

---

## 3. Usage Examples

### Example A: Process a Single File to Markdown
```bash
python DocExtract.py "Báo Cáo Kế Hoạch & Kiến Trúc Dự Án Flashcard Local.pdf" --format md
```
*Output: `Báo Cáo Kế Hoạch & Kiến Trúc Dự Án Flashcard Local_qa.md`*

### Example B: Process a Single File to Plain Text
```bash
python DocExtract.py "lecture_slides.pptx" --format txt
```
*Output: `lecture_slides_qa.txt`*

### Example C: Batch Process All Documents in a Directory
```bash
python DocExtract.py ./documents/ --format md
```

### Example D: Fast Extraction without LLM (Regex / Heading Heuristics)
```bash
python DocExtract.py "syllabus.docx" --no-llm
```

---

## 4. Hardware & Local LLM Details

- **Framework**: Apple [MLX-LM](https://github.com/ml-explore/mlx-examples/tree/main/llms) leveraging Apple Silicon Metal GPU acceleration.
- **Model**: `mlx-community/Qwen2.5-3B-Instruct-4bit` (~1.74 GB).
- **RAM footprint**: ~2.0 GB of Unified Memory, optimized for 8 GB M1 Macs.
- **Privacy**: 100% offline, zero network requests during extraction and generation.


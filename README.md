# Flashcard Maker - Document to Question & Definition Pairs Converter

A local-first document processor and web application for converting **PDF, DOC/DOCX, and PPT/PPTX** files into high-yield **Question & Definition/Answer** flashcards using **Microsoft MarkItDown**, **PyMuPDF**, and **Qwen 2.5 3B** — with **CUDA 4-bit QLoRA LOSO fine-tuning** and a **Vercel + Tailscale Funnel** remote GPU backend.

---

## Architecture Overview

```
Input File (.pdf, .docx, .pptx) or Web UI (Vercel Next.js)
            │
            ├──► Web Proxy (/api/extract) ──► Tailscale Funnel (HTTPS)
            │                                        │ (Bearer Auth)
            ▼                                        ▼
┌──────────────────────────────────────────────────────────┐
│  Extractor: Microsoft MarkItDown (PyMuPDF PDF fallback)  │
└──────────────────────────┬───────────────────────────────┘
                           │ Raw text / markdown
                           ▼
┌──────────────────────────────────────────────────────────┐
│  LLM: Qwen 2.5 3B Instruct                               │
│  • Windows/Linux: PyTorch + CUDA 4-bit NF4 (+ LoRA)      │
│  • Apple Silicon: MLX 4-bit Metal GPU                    │
│  • Fallback: Regex/Heading heuristics (--no-llm)         │
└──────────────────────────┬───────────────────────────────┘
                           │ Structured Q&A JSON ([{"front", "back"}])
                           ▼
             Output (.md / .txt) or JSON API response
```

---

## Project Structure

```text
Flashcard_Maker/
├── DocExtract.py                 # CLI document-to-flashcard extractor (supports --adapter)
├── api_server.py                 # Local HTTP API (:8000) with Bearer auth & dynamic LoRA switching
├── start.py                      # Unified launcher for local backend + Next.js frontend
├── data/
│   ├── raw/                      # Source .docx files + ground_truth_training_dataset.json(l)
│   ├── processed/                # Chat-formatted samples (all_chat_samples.jsonl)
│   └── loso_folds/               # 5 Leave-One-Subject-Out (LOSO) train/val folds
├── training/
│   ├── prepare_loso.py           # Converts ground-truth dataset into 5 LOSO folds
│   ├── train_loso.py             # 4-bit QLoRA fine-tuning on CUDA across LOSO folds
│   ├── eval_loso.py              # Evaluates JSON validity & token F1 on held-out subjects
│   ├── watch_and_run.ps1         # Overnight training/eval watchdog with scheduled cutoff
│   ├── requirements-cuda.txt     # CUDA training & inference dependencies
│   └── configs/
│       └── qwen2.5_3b_lora.yaml  # QLoRA hyperparameters (tuned for 4 GB+ VRAM)
├── outputs/
│   └── loso_adapters/            # Trained per-fold LoRA adapters & loso_summary.json
└── web/                          # Next.js + Tailwind frontend & Vercel /api/extract proxy
```

---

## 1. Quick Start (CLI Extraction)

The scripts automatically detect `.venv` (`Scripts/python.exe`, `python.exe`, or `bin/python`):

### Single Document (Base Model)
```bash
python DocExtract.py "path/to/document.pdf"
```

### Single Document with a Fine-Tuned LoRA Adapter
```bash
python DocExtract.py "data/raw/01_cellular_biology.docx" --adapter "outputs/loso_adapters/fold_01_cellular_biology"
```

### Command-Line Options

| Flag | Argument | Description | Default |
| :--- | :--- | :--- | :--- |
| `input` | `[file or folder]` | Path to target document or directory. If omitted, scans current directory. | `None` |
| `--format` | `md` \| `txt` | Export file format. | `md` |
| `--adapter` | `[path]` | Path to a trained LoRA adapter directory (or set `FLASHCARD_ADAPTER_PATH`). | `None` |
| `--no-llm` | *flag* | Skips LLM inference and uses fast regex heuristic patterns instead. | `False` |

---

## 2. LOSO QLoRA Training & Evaluation (CUDA)

The dataset is organized into **5 Leave-One-Subject-Out (LOSO) folds** (`01_cellular_biology`, `02_macroeconomics`, `03_contract_law`, `04_machine_learning`, `05_thermodynamics`), holding out one subject per fold.

### Setup Dependencies
```powershell
pip install -r training/requirements-cuda.txt
```

### Prepare Folds, Train, and Evaluate
```powershell
# 1. Regenerate LOSO folds from data/raw/ground_truth_training_dataset.jsonl
.\.venv\python.exe training\prepare_loso.py

# 2. Train all 5 LOSO folds on CUDA (or pass --fold fold_01_cellular_biology)
.\.venv\python.exe training\train_loso.py

# 3. Evaluate all trained adapters on their held-out subjects
.\.venv\python.exe training\eval_loso.py
```

### Overnight Watchdog (Optional)
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File training\watch_and_run.ps1 -StopHour 7 -StopMinute 0
```

---

## 3. Web App + Tailscale Funnel Remote GPU Backend

You can deploy `web/` to **Vercel** and securely use your local GPU as the inference backend via **Tailscale Funnel**:

1. **Configure Local Backend Secret** (copy `.env.example` to `.env`):
   ```env
   BACKEND_API_SECRET=your-long-random-secret
   ```
2. **Start the Local API Server**:
   ```powershell
   .\.venv\python.exe api_server.py
   ```
   - `GET /health` reports model status, `auth_required`, and `available_adapters`.
   - `POST /api/extract` requires `Authorization: Bearer <BACKEND_API_SECRET>` and accepts an optional `"adapter"` field (e.g. `"fold_01_cellular_biology"` or `"base"`) to swap LoRA adapters in-place without reloading base weights.
3. **Expose Port 8000 with Tailscale Funnel**:
   ```powershell
   tailscale funnel 8000
   ```
4. **Configure Vercel Environment Variables** (see `web/.env.example`):
   - `BACKEND_URL`: `https://<your-node>.ts.net`
   - `BACKEND_API_SECRET`: same secret as your local `.env`
   - `BACKEND_TIMEOUT_MS`: `55000`

---

## 4. Hardware & Local LLM Details

- **Windows / Linux (CUDA)**: `Qwen/Qwen2.5-3B-Instruct` via PyTorch + `bitsandbytes` **4-bit NF4** quantization (runs training and inference within **4 GB VRAM** such as RTX 3050 Laptop GPU).
- **Apple Silicon (Mac)**: `mlx-community/Qwen2.5-3B-Instruct-4bit` (~1.74 GB) via Apple [MLX-LM](https://github.com/ml-explore/mlx-examples/tree/main/llms).
- **Privacy**: 100% local processing on your own hardware; Vercel proxies only to your authenticated Tailscale Funnel endpoint.

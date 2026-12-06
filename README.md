# Flashcard AI — Local-First Learning & Knowledge Management Platform

A privacy-focused, local-first personal knowledge management and spaced-repetition learning platform evolving **Flashcard Maker** into an end-to-end learning workspace. It combines **Microsoft MarkItDown**, **PyMuPDF**, **YouTube transcript extraction**, **local Qwen 2.5 3B / Ollama inference**, **Next.js 15**, **Auth.js v5**, **IndexedDB**, and **deterministic FSRS spaced repetition**.

> **Local-First AI Policy:** Cloud LLM providers (OpenAI, OpenRouter, Groq, Together, etc.) are removed from the default processing and generation pipeline. Uploaded documents, extracted text, prompts, and flashcards are never silently transmitted to external cloud AI services.

---

## 1. Architecture Overview

```text
Browser (Next.js 15 App Router Client)
  ├─ UI: Quick Studio (/), Workspace (/workspace), Ingest (/ingest),
  │      AI Generate (/generate), Study (/study), Analytics (/analytics),
  │      Retention & Backup (/backup), Community (/community), Settings (/settings)
  └─ Local-First Persistence: IndexedDB (isolated per userId or demo_sandbox)
       └─ Folders, Pages, Notes, Summaries, Decks, Flashcards, Source Refs,
          Tags, Favorites, FSRS State, Study Sessions, Review Logs,
          Temp Extractions (≤24h TTL), Protected Archives (ZIP Blobs)
                │
                │ Same-Origin HTTPS + HTTP-only Session Cookie
                ▼
Next.js 15 Server (Auth.js v5 + SQLite/LibSQL via @libsql/client)
  ├─ Identity & Public Metadata DB:
  │    - users (scrypt salted hashes), oauth_accounts (Google OAuth),
  │      password_reset_tokens (SHA-256 single-use), retention_records,
  │      public_decks, public_deck_comments, public_deck_reports
  ├─ Email Transport: Resend API or SMTP (Nodemailer) — honest delivery status
  └─ Server-Side Local Bridge (/api/ingest/*, /api/ai/*, /api/models/health):
       - Injects server-only BACKEND_API_SECRET
       - Routes AI strictly to Python Qwen or Local Ollama (Cloud AI disabled)
                │                                    │
                ▼                                    ▼
Python Local Service (api_server.py :8000)   Local Ollama Daemon (:11434)
  ├─ MarkItDown + PyMuPDF (.pdf/.docx/.pptx/.txt/.md)
  ├─ YouTube Transcripts (captions + timestamps)
  └─ Qwen 2.5 3B Instruct (MLX / CUDA 4-bit NF4 + LOSO LoRA adapters)
```

---

## 2. Technology Stack & Dependencies

- **Frontend / Server**: Next.js `15.5.29` (App Router), React `18.3`, TypeScript `5.4`, Tailwind CSS `3.4`, `lucide-react`
- **Authentication & Server DB**: `next-auth@5.0.0-beta.32`, `@libsql/client` (SQLite local file or Turso), `zod`, `nodemailer@^10.6.2`
- **Local-First Browser Storage & Backups**: `idb` (IndexedDB), `jszip` (verified ZIP backup/restore)
- **Spaced Repetition**: `ts-fsrs@^5.4.2` (deterministic FSRS scheduler)
- **Python Ingestion & Local LLM**: `markitdown[docx,pdf,pptx]`, `pymupdf`, `youtube-transcript-api`, plus optional `mlx-lm` (Mac) or PyTorch/CUDA `transformers`, `peft`, `bitsandbytes` (`training/requirements-cuda.txt`)
- **Testing & Quality**: Vitest `5.1`, `fake-indexeddb`, `pytest`, ESLint 9 (`eslint-config-next`), TypeScript (`tsc --noEmit`)

---

## 3. Installation & Local Development

### 3.1 Install Web Dependencies
```bash
cd web
npm ci
```

### 3.2 Install Python Ingestion Dependencies
```bash
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-ingestion.txt
```
*(Optional for local GPU Qwen 2.5 3B inference/LoRA training on CUDA: `pip install -r training/requirements-cuda.txt`.)*

### 3.3 Configure Environment Variables
Copy the example files and set real secrets locally (never commit `.env` or `web/.env.local`):
```bash
cp .env.example .env
cp web/.env.example web/.env.local
```

Key variables in `web/.env.local`:
| Variable | Purpose | Required |
| :--- | :--- | :--- |
| `AUTH_SECRET` | Auth.js JWT/session signing key (`openssl rand -base64 32`) | Yes |
| `AUTH_URL` | Canonical web URL (`http://localhost:3000`) | Yes |
| `DATABASE_URL` | LibSQL/SQLite URL (`file:./data/platform.db` or `libsql://...`) | Yes (defaults to `./data/platform.db`) |
| `BACKEND_URL` | Python local bridge URL (`http://127.0.0.1:8000`) | For Python ingestion/Qwen |
| `BACKEND_API_SECRET` | Shared server-to-server Bearer secret (never exposed to browser) | Recommended |
| `OLLAMA_BASE_URL` | Local Ollama endpoint (`http://127.0.0.1:11434`) | Optional |
| `ENABLE_GOOGLE_OAUTH` | Deferred for initial launch (`false` default; set `true` with Google client keys to enable) | Optional |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Real Google OAuth 2.0 credentials (only used when `ENABLE_GOOGLE_OAUTH=true`) | Optional |
| `EMAIL_FROM` + (`RESEND_API_KEY` or `SMTP_*`) | Password reset & 30-day retention reminder emails | Optional |
| `ENABLE_DEMO_MODE` | Enables isolated Demo Sandbox login (`true`/`false`) | Optional |
| `TRUST_PROXY_HEADERS` | Set `true` ONLY behind a trusted proxy stripping `X-Forwarded-For`/`X-Real-IP` (`false` default) | Optional |

*(Note: Rate limiting uses process-local in-memory buckets (`Map`). Keep `TRUST_PROXY_HEADERS=false` when running locally or exposed directly so callers cannot bypass limits via spoofed `X-Forwarded-For` headers; multi-instance serverless deployments require replacing the in-memory store with Redis or LibSQL.)*

### 3.4 Start the Application
Run both Python ingestion/Qwen bridge and Next.js web app:
```bash
python start.py
```
Or run them separately:
```bash
# Terminal 1: Python local ingestion & Qwen server (:8000)
./.venv/bin/python api_server.py

# Terminal 2: Next.js web app (:3000)
cd web && npm run dev
```

---

## 4. Authentication, Demo Account & Local Persistence Boundaries

### 4.1 Authentication vs. Local-Only Learning Data
- **Initial Launch Authentication**: Supports **Email/Password** registration and sign-in, **One-Click Demo Sandbox**, and email-based **Password Reset** (when `RESEND_API_KEY` or `SMTP_HOST` is configured). Google OAuth is **deferred** for initial release (`ENABLE_GOOGLE_OAUTH=false`) while keeping its `email_verified === true` implementation isolated for future activation.
- **Server-side Auth (`Auth.js v5` + `LibSQL/SQLite`)**: Stores user accounts, scrypt-salted password hashes (`crypto.scrypt` + `timingSafeEqual`), conditional Google OAuth links, single-use SHA-256 password-reset tokens, retention deadline records, and explicitly published public decks.
- **Browser-side Learning Data (`IndexedDB`)**: Each user's personal folders, notes, summaries, source references, temporary extractions, decks, flashcards, FSRS scheduling state, study sessions, and review logs are stored **locally in browser IndexedDB** under an isolated database (`flashcard_platform__user_<id>`).
- **Cross-Device Behavior (No Automatic Cloud Sync)**: Signing into the same account on a different browser or device authenticates your profile identity, **but does not synchronize personal notes, decks, or review history automatically**. Use **Backup -> Download Full Backup ZIP** and **Restore from Backup ZIP** to move data between devices.

### 4.2 Safe Demo Sandbox Setup
- Click **One-Click Demo Sandbox Login (Isolated Data)** on `/login`.
- Authenticates into a dedicated sandbox user (`demo@local.flashcard-platform.test`, `role: "demo"`) with no hardcoded password in frontend code.
- Demo data lives exclusively inside `flashcard_platform__demo_sandbox` in IndexedDB and cannot publish to the Community Library, post comments, submit moderation reports, modify server credentials/profile, use password reset, or read real users' databases.
- Click **Reset Demo Data** in the top Demo Sandbox banner (or in `/settings`) at any time to restore the demo workspace to its known initial sample state.
- To disable demo mode in production, set `ENABLE_DEMO_MODE=false`.

---

## 5. Knowledge Ingestion & Local AI Workflow

1. **Document Ingestion (`/ingest` -> `/api/ingest/document` -> Python `api_server.py`)**:
   - Supports `.pdf`, `.docx`, `.doc`, `.pptx`, `.ppt`, `.txt`, `.md` (25 MB limit, extension + magic-byte validation).
   - Uses **Microsoft MarkItDown** (`DocExtract.py`), falling back to **PyMuPDF** (`<!-- Page N -->`) for PDFs.
   - Uploaded binary files are written to an isolated temp file during extraction and **deleted immediately** afterwards.
2. **YouTube Transcript Ingestion (`/ingest` -> `/api/ingest/youtube` -> Python `api_server.py`)**:
   - Uses `youtube-transcript-api` to fetch available captions with real `[MM:SS]` timestamps without downloading video files.
   - **Limitations**: Fails transparently if a video has captions disabled, is private/unavailable, lacks the requested language, or is rate-limited by YouTube. Internet access is used only to retrieve captions; all downstream processing and AI generation run locally.
3. **Explicit User Choice (No Auto-Generation)**:
   - After previewing extracted text and source metadata, users choose **Generate Flashcards**, **Create Summary**, **Save Notes to Workspace**, **Retain Source Text**, or **Discard**.
4. **Local-Only AI Generation (`/generate` & `/` Quick Studio) & Fallback Behavior**:
   - **Quick Studio (`/`)**: Publicly accessible for fast local testing (`64 KB` body limit; anonymous AI extraction capped at `4,000` chars and `5` AI requests / 15 min per client, `15` / 15 min global, or `20` heuristic requests / 15 min; authenticated users allow up to `12,000` chars and `25` requests / 10 min).
   - **Quick AI** and **Advanced Mode** (`/generate`: difficulty, count, card types `qa`/`definition`/`cloze`/`mcq`, language, focus topics, verified non-fabricated citations) run strictly via **Local Qwen 2.5 3B** (`api_server.py`) or **Local Ollama** (`/api/models/health`).
   - Outputs are validated with **Zod** schemas; untrusted document/transcript text is isolated inside `<UNTRUSTED_STUDY_MATERIAL>` delimiters. All custom mutating API routes enforce same-origin CSRF checks (`Origin`/`Referer`/`Sec-Fetch-Site`).
   - If local AI is offline or returns invalid JSON, the UI reports the error and offers **Retry**, **Switch Local Engine**, or **Use Non-AI Heuristic Fallback**.

---

## 6. Data Retention, Cleanup & ZIP Backup Policy (`/backup`)

| Data Category | Storage Location | Retention & Lifecycle Rule |
| :--- | :--- | :--- |
| **Original Uploaded Files** | Server temp file (during extraction) | **Discarded immediately** in `finally` block after text extraction. |
| **Extracted Source Text (Default)** | Browser IndexedDB (`tempExtractions`) | **Ephemeral 24-hour TTL** (`ephemeral_24h`); auto-purged after 24 hours. |
| **Retained Temp Source Text** | Browser IndexedDB (`tempExtractions`) | Cleaned automatically if unused (`lastAccessedAt`) for **>30 days**. |
| **Protected Source Text** | IndexedDB + server `retention_records` | Requires **reconfirmation every 30 days**. Overdue items trigger a reminder email (if email transport configured) and enter a **7-day grace period**. After grace expires, data is archived to a **SHA-256 verified, readable ZIP**, preserved in `archives`, and only then deactivated/cleared from active in-app use. Download and re-import to reuse. |
| **User Learning Content** | Browser IndexedDB (`folders`, `pages`, `decks`, `cards`, `studySessions`, `reviewLogs`) | **Never deleted by temporary cleanup.** Retained until user deletes or exports. |
| **Full Backup ZIP** | Downloaded `.zip` file | Contains `manifest.json` (`formatVersion: "1.0.0"`), folders, pages, notes, summaries, decks, cards, source references, study sessions, review logs, and optional retained source text. Restores enforce ZIP path-traversal validation, size/entry-count limits, and `userId` re-scoping. |

### Browser Storage & Privacy Limitations
- IndexedDB storage capacity depends on browser origin quotas and free disk space; browsers may evict site storage under severe disk pressure unless persistent storage is granted.
- Because personal learning data is stored locally in IndexedDB, clearing browser site data permanently erases unbacked-up notes, decks, and review history. Export ZIP backups regularly.

---

## 7. Spaced Repetition Engine & Learning Analytics

- **Deterministic FSRS (`web/src/lib/study/fsrsEngine.ts`)**: Powered by `ts-fsrs` (`request_retention: 0.9`, `enable_fuzz: false` for deterministic intervals). AI answer evaluation (`/api/ai/evaluate-answer`) grades semantic equivalence and provides formative feedback **separately** from FSRS interval scheduling—AI never invents review intervals.
- **Calculated Metrics (`/analytics`)**:
  - **Daily Streak / Longest Streak**: Consecutive calendar days (in user's configured/browser timezone) with ≥1 recorded review in `reviewLogs`.
  - **Accuracy %**: `count(rating >= 2) / totalReviews * 100` from actual `reviewLogs` (displayed as `—` when 0 reviews).
  - **Estimated Deck Mastery**: Heuristic estimate from FSRS memory stability (`state === 2` Review with `stability >= 14` days and `reps >= 2`, or manually marked mastered), explicitly labeled as an estimate.

---

## 8. Learning Science & Research Foundations

The study engine and formative feedback design are informed by peer-reviewed cognitive/educational psychology and spaced-repetition optimization research. **Note:** These published studies inform the platform's design principles; they do not constitute clinical validation of this specific software implementation.

1. **Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., & Rohrer, D. (2006).** *Distributed practice in verbal recall tasks: A review and quantitative synthesis.* Psychological Bulletin, 132(3), 354–380. DOI: [`10.1037/0033-2909.132.3.354`](https://doi.org/10.1037/0033-2909.132.3.354)
   - *What was studied:* Quantitative meta-analysis of 839 distributed-practice assessments across 317 experiments (184 articles), analyzing inter-study intervals (ISI) and retention intervals.
   - *Evidence & limitations:* Spacing study episodes reliably improves delayed retention compared with massed cramming, and optimal ISI scales with desired retention interval; however, most included studies tested verbal recall in controlled lab intervals rather than multi-modal self-directed PKM workflows.
   - *Design influence:* Drives the continuous FSRS review queue and spacing intervals across days/weeks rather than single-session cramming.

2. **Roediger, H. L., III, & Karpicke, J. D. (2006).** *Test-enhanced learning: Taking memory tests improves long-term retention.* Psychological Science, 17(3), 249–255. DOI: [`10.1111/j.1467-9280.2006.01693.x`](https://doi.org/10.1111/j.1467-9280.2006.01693.x)
   - *What was studied:* Experiments comparing repeated studying (rereading prose passages) against active retrieval testing on delayed retention (5 min, 2 days, 1 week).
   - *Evidence & limitations:* Active retrieval testing reduced forgetting over 1 week relative to repeated reading even without immediate feedback, though immediate cramming briefly favored rereading at 5 minutes.
   - *Design influence:* Study mode prioritizes active recall interactions (typed free-recall, cloze deletion, MCQ, and delayed reveal before self-rating) instead of passive note rereading.

3. **Dunlosky, J., Rawson, K. A., Marsh, E. J., Nathan, M. J., & Willingham, D. T. (2013).** *Improving students' learning with effective learning techniques: Promising directions from cognitive and educational psychology.* Psychological Science in the Public Interest, 14(1), 4–58. DOI: [`10.1177/1529100612453266`](https://doi.org/10.1177/1529100612453266)
   - *What was studied:* Comprehensive review evaluating 10 common learning techniques across learner characteristics, materials, and criterion tasks.
   - *Evidence & limitations:* Rated **practice testing** and **distributed practice** as having high utility across diverse learners and materials, while highlighting that passive strategies (highlighting, rereading) have low utility; notes implementation fidelity matters outside labs.
   - *Design influence:* Combines ingestion-to-active-flashcard conversion with FSRS distributed scheduling and discourages passive auto-summarization without learner intent.

4. **Shute, V. J. (2008).** *Focus on formative feedback.* Review of Educational Research, 78(1), 153–189. DOI: [`10.3102/0034654307313795`](https://doi.org/10.3102/0034654307313795)
   - *What was studied:* Synthesis of formative feedback literature examining verification vs. elaborated, task-specific feedback, timing, and learner factors.
   - *Evidence & limitations:* Task-focused, elaborated feedback (explaining why an answer is incomplete or incorrect and showing the target concept) generally outperforms bare right/wrong verification, though overly complex or untimely feedback can hinder learning.
   - *Design influence:* Typed-answer evaluation returns structured formative feedback (`expectedAnswer`, `missingConcepts`, `incorrectConcepts`, `explanation`, `suggestedImprovement`) after learner attempt rather than bare binary grading, and surfaces uncertainty flags when local AI confidence is low.

5. **Ye, J., Su, J., & Cao, Y. (2022) & Su, J., et al. (2023) — FSRS Memory Modeling.**
   - Ye, J., Su, J., & Cao, Y. (2022). *A Stochastic Shortest Path Algorithm for Optimizing Spaced Repetition Scheduling.* Proceedings of the 28th ACM SIGKDD Conference on Knowledge Discovery and Data Mining (KDD '22), 4381–4390. DOI: [`10.1145/3534678.3539081`](https://doi.org/10.1145/3534678.3539081)
   - Su, J., Ye, J., et al. (2023). *Optimizing Spaced Repetition Schedule by Capturing the Dynamics of Memory.* IEEE Transactions on Knowledge and Data Engineering (TKDE). DOI: [`10.1109/TKDE.2023.3251721`](https://doi.org/10.1109/TKDE.2023.3251721)
   - *What was studied:* Modeling memory stability, difficulty, and forgetting curves on large-scale review logs to minimize total review cost for a target retention probability (foundation of Open Spaced Repetition / FSRS).
   - *Evidence & limitations:* Outperformed baseline heuristic schedulers on benchmark review datasets; real-world accuracy still depends on consistent learner self-rating calibration and default vs. personalized parameters.
   - *Design influence:* Uses deterministic `ts-fsrs` state tracking (`stability`, `difficulty`, `reps`, `lapses`, `state`) kept strictly independent of LLM output.

---

## 9. Verification, Testing & Build Commands

```bash
# Python ingestion, API bridge, and eval plotting tests (from repo root)
./.venv/bin/pytest -v tests/test_ingestion.py tests/test_eval_plotting.py

# Web unit & integration tests (from web/)
cd web
npm test

# TypeScript typecheck
npm run typecheck

# ESLint check
npm run lint

# Production build
npm run build

# Dependency security audit
npm audit
```

---

## 10. Known Limitations, LOSO Training Eval & CLI Usage

- **CLI Extraction (`DocExtract.py`)**: Preserved for batch CLI conversion (`python DocExtract.py "path/to/doc.pdf" --no-llm` or with `--adapter`).
- **LOSO Evaluation & Trend Charts (`training/eval_loso.py`)**: Evaluates held-out folds on CUDA, records run history in `outputs/loso_adapters/eval_history.json`, exports `loso_eval_table.csv`, and renders a 4-panel Matplotlib dashboard (`outputs/loso_adapters/loso_eval_charts.png`). Use `python training/eval_loso.py --plot-only` to regenerate charts and tables from an existing `loso_summary.json` without re-running CUDA inference.
- **Local LLM Hardware**: Running Qwen 2.5 3B locally requires Apple Silicon MLX (~2–4 GB unified memory) or NVIDIA CUDA 4-bit NF4 (4 GB+ VRAM), or local Ollama (`qwen2.5:3b`). When neither is running, document ingestion via MarkItDown/PyMuPDF and deterministic FSRS studying still work offline, and extraction offers explicit non-AI heuristic fallback.
- **Email & Deferred Google OAuth**: Password reset and retention reminder emails require configuring `EMAIL_FROM` + (`RESEND_API_KEY` or `SMTP_*`); when unconfigured, the app reports honest disabled/unconfirmed status rather than simulating success. Google OAuth is deferred for initial launch (`ENABLE_GOOGLE_OAUTH=false`) and remains hidden until explicitly enabled with `ENABLE_GOOGLE_OAUTH=true`, `GOOGLE_CLIENT_ID`, and `GOOGLE_CLIENT_SECRET`.

---

## 11. Recent Fixes & Deployment Notes

### 2026-12-06 — Vercel + Local Backend Integration & Study Eval Fixes
- **Community Demo Seeding (`web/src/lib/community/demoSeeder.ts`)**: Added idempotent seeding for 5 sample authors, 8 public decks, and 9 comments in `/community` and `/community/[slug]`, gated behind `ENABLE_DEMO_MODE=true` with reserved `@demo.flashcard-platform.test` emails blocked from password auth, registration, OAuth linking, and password reset.
- **Remote SQLite DB Bridge (`api_server.py`, `web/src/lib/db/client.ts`)**: Added Bearer-authenticated `POST /api/db/execute` and `POST /api/db/execute-multiple` endpoints in `api_server.py` (using Python's `sqlite3` with WAL mode and thread locking) and `RemoteBackendDbClient` in `web/src/lib/db/client.ts`. When `DATABASE_URL` is unset (or set to `backend`/`msi`) and `BACKEND_URL` is configured (e.g., Vercel connecting to a local GPU host via a public HTTPS tunnel such as Tailscale Funnel on port `8443` or Cloudflare Tunnel), Auth.js, retention, and Community queries automatically route to `data/platform.db` on the local backend—removing the need for a separate cloud database on read-only serverless hosts.
- **Typed AI Answer Evaluation (`web/src/lib/ai/schemas.ts`, `web/src/lib/ai/evaluateAnswer.ts`, `web/src/app/api/ai/evaluate-answer/route.ts`, `web/src/components/study/StudyPlayer.tsx`)**:
  - Added multi-stage `tryParseJsonRelaxed` recovery in `schemas.ts` to strip trailing commas, line-start `//` comments, and repair single-quoted/unquoted object keys from small local LLM outputs.
  - Normalized common local Qwen 2.5 3B JSON field variations (such as `"75%"` or `0–100` numeric scores, capitalized/variant verdicts like `"Partially Correct"`, and `null` arrays/strings) before Zod validation (`AnswerEvaluationSchema`), resolving `502 Bad Gateway` (`INVALID_EVALUATION_OUTPUT`) errors when local inference succeeded.
  - Tightened the evaluation prompt (omitting redundant `expectedAnswer` generation and capping feedback to 1 short sentence), reduced `maxTokens` to `160`, set `maxDuration = 60` (for Vercel Fluid Compute), and added safe non-JSON/HTTP `504` error handling in `StudyPlayer.tsx`.
- **Production Env Checklist (Vercel + Local `api_server.py`)**: Ensure `AUTH_SECRET`, `AUTH_URL` (canonical `https://...vercel.app` URL), `BACKEND_URL` (public `https://...` tunnel URL to `api_server.py`), `BACKEND_API_SECRET` (matching local `.env`), and `ENABLE_DEMO_MODE=true` are enabled for **Production** (not only Preview), with **Fluid Compute** enabled in Vercel Functions.


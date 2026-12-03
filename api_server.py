#!/usr/bin/env python3
"""
Local HTTP API Bridge connecting Next.js to DocExtract.py:
- Knowledge Ingestion (MarkItDown, PyMuPDF, YouTube Transcripts)
- Local LLM Inference (Qwen 2.5 3B via MLX or PyTorch/CUDA + LoRA adapters)
"""

import base64
import binascii
import hmac
import io
import json
import os
import sqlite3
import sys
import tempfile
import threading
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
ADAPTERS_ROOT = (ROOT_DIR / "outputs" / "loso_adapters").resolve()
PLATFORM_DB_PATH = Path(
    os.environ.get("PLATFORM_DB_PATH") or (ROOT_DIR / "data" / "platform.db")
).resolve()
_DB_LOCK = threading.Lock()

ALLOWED_UPLOAD_EXTENSIONS = {".pdf", ".docx", ".doc", ".pptx", ".ppt", ".txt", ".md"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB raw file limit
MAX_REQUEST_BYTES = 36 * 1024 * 1024  # Accommodates base64 JSON envelope


def _load_dotenv(env_path: Path) -> None:
    """Load simple KEY=VALUE pairs from .env into os.environ without external deps."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


_load_dotenv(ROOT_DIR / ".env")
BACKEND_API_SECRET = os.environ.get("BACKEND_API_SECRET", "").strip()
ALLOWED_ORIGIN = os.environ.get("ALLOWED_ORIGIN", "http://localhost:3000").strip()

# Auto-re-execute inside local .venv only when launched directly outside .venv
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

try:
    from DocExtract import (
        MARKITDOWN_AVAILABLE,
        MLX_AVAILABLE,
        PYMUPDF_AVAILABLE,
        TRANSFORMERS_AVAILABLE,
        YOUTUBE_TRANSCRIPT_AVAILABLE,
        YouTubeIngestionError,
        extract_document_with_metadata,
        extract_pairs_heuristic,
        extract_pairs_with_llm,
        extract_youtube_transcript,
        get_llm_model,
    )
except ImportError:
    print("[Error] Could not import DocExtract.py. Make sure you run from the project root.")
    sys.exit(1)

PORT = int(os.environ.get("BACKEND_PORT", "8000"))


class FlashcardAPIHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", ALLOWED_ORIGIN)
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, status_code: int, payload: dict):
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(encoded)

    def _is_authorized(self) -> bool:
        secret = os.environ.get("BACKEND_API_SECRET", BACKEND_API_SECRET).strip()
        if not secret:
            return True
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return False
        token = auth_header[len("Bearer "):].strip()
        return hmac.compare_digest(token, secret)

    def _read_json_body(self) -> dict:
        content_length = int(self.headers.get("Content-Length", 0))
        if content_length <= 0:
            raise ValueError("Empty request body")
        if content_length > MAX_REQUEST_BYTES:
            raise OverflowError("Request payload exceeds maximum allowed size")
        raw = self.rfile.read(content_length).decode("utf-8")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("JSON object expected")
        return data

    def _resolve_adapter(self, adapter_name: str | None) -> Path | None:
        if not adapter_name or adapter_name == "base":
            return None
        candidate = (ADAPTERS_ROOT / adapter_name).resolve()
        if ADAPTERS_ROOT not in candidate.parents or not (candidate / "adapter_config.json").exists():
            raise ValueError(f"Unknown or invalid LoRA adapter: '{adapter_name}'")
        return candidate

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path == "/health" or self.path == "/":
            active_model = "heuristic_fallback"
            if MLX_AVAILABLE:
                active_model = "mlx-community/Qwen2.5-3B-Instruct-4bit"
            elif TRANSFORMERS_AVAILABLE:
                active_model = "Qwen/Qwen2.5-3B-Instruct"

            adapters = []
            if ADAPTERS_ROOT.exists():
                adapters = sorted(
                    d.name for d in ADAPTERS_ROOT.iterdir()
                    if d.is_dir() and (d / "adapter_config.json").exists()
                )

            secret = os.environ.get("BACKEND_API_SECRET", BACKEND_API_SECRET).strip()
            resp = {
                "status": "healthy",
                "auth_required": bool(secret),
                "db_bridge_available": True,
                "mlx_available": MLX_AVAILABLE,
                "transformers_available": TRANSFORMERS_AVAILABLE,
                "markitdown_available": MARKITDOWN_AVAILABLE,
                "pymupdf_available": PYMUPDF_AVAILABLE,
                "youtube_transcript_available": YOUTUBE_TRANSCRIPT_AVAILABLE,
                "model": active_model,
                "available_adapters": adapters,
                "platform": sys.platform,
            }
            self._send_json(200, resp)
        else:
            self.send_response(404)
            self.end_headers()

    def _validate_upload_content(self, ext: str, raw_bytes: bytes) -> str | None:
        if ext == ".pdf":
            if not raw_bytes.startswith(b"%PDF-"):
                return "Invalid PDF signature."
        elif ext in {".docx", ".pptx"}:
            if not raw_bytes.startswith(b"PK"):
                return f"Invalid {ext.upper()} archive signature."
            try:
                with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
                    names = set(zf.namelist())
                    expected = "word/document.xml" if ext == ".docx" else "ppt/presentation.xml"
                    if "[Content_Types].xml" not in names or expected not in names:
                        return f"Invalid {ext.upper()} OOXML document structure."
            except zipfile.BadZipFile:
                return f"Malformed {ext.upper()} archive."
        elif ext in {".doc", ".ppt"}:
            ole2 = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
            if not (raw_bytes.startswith(ole2) or (ext == ".doc" and raw_bytes.startswith(b"{\\rtf"))):
                return f"Invalid legacy {ext.upper()} binary signature."
        elif ext in {".txt", ".md"}:
            if b"\x00" in raw_bytes[:8192] or raw_bytes.startswith((b"\x7fELF", b"MZ", b"%PDF-", b"PK\x03\x04")):
                return f"Binary content disguised as {ext} is not allowed."
        return None

    def _handle_ingest_file(self, body: dict):
        filename = str(body.get("filename") or "").strip()
        content_b64 = body.get("contentBase64")
        if not filename or not isinstance(content_b64, str) or not content_b64:
            self._send_json(400, {"error": "filename and contentBase64 are required."})
            return

        safe_name = Path(filename.replace("\\", "/")).name
        safe_name = "".join(ch for ch in safe_name if ord(ch) >= 32 and ch != "\x7f").strip()
        ext = Path(safe_name).suffix.lower()
        if ext not in ALLOWED_UPLOAD_EXTENSIONS:
            self._send_json(
                400,
                {"error": f"Unsupported file format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_UPLOAD_EXTENSIONS))}"},
            )
            return

        try:
            raw_bytes = base64.b64decode(content_b64, validate=True)
        except (binascii.Error, ValueError):
            self._send_json(400, {"error": "Invalid base64 file content."})
            return

        if len(raw_bytes) == 0:
            self._send_json(400, {"error": "Uploaded file is empty."})
            return
        if len(raw_bytes) > MAX_UPLOAD_BYTES:
            self._send_json(413, {"error": "Uploaded file exceeds 25 MB limit."})
            return

        content_err = self._validate_upload_content(ext, raw_bytes)
        if content_err:
            self._send_json(400, {"error": content_err})
            return

        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=ext) as tmp:
                tmp.write(raw_bytes)
                temp_path = Path(tmp.name)

            extracted = extract_document_with_metadata(temp_path, original_filename=safe_name)
            extracted["fileSizeBytes"] = len(raw_bytes)
            self._send_json(200, extracted)
        finally:
            if temp_path and temp_path.exists():
                try:
                    temp_path.unlink()
                except OSError:
                    pass

    def _handle_ingest_youtube(self, body: dict):
        url = str(body.get("url") or "").strip()
        languages = body.get("languages")
        if not url:
            self._send_json(400, {"error": "YouTube URL is required."})
            return
        if languages is not None and not isinstance(languages, list):
            self._send_json(400, {"error": "languages must be an array of language codes."})
            return

        try:
            result = extract_youtube_transcript(url, preferred_languages=languages)
            self._send_json(200, result)
        except YouTubeIngestionError as err:
            self._send_json(
                err.status_code,
                {"error": str(err), "code": err.code, **err.details},
            )

    def _handle_ai_chat(self, body: dict):
        system_prompt = str(body.get("systemPrompt") or "").strip()
        user_prompt = str(body.get("userPrompt") or "").strip()
        adapter_name = body.get("adapter")
        max_tokens = min(int(body.get("maxTokens") or 1400), 2048)

        if not user_prompt:
            self._send_json(400, {"error": "userPrompt is required."})
            return
        if not (MLX_AVAILABLE or TRANSFORMERS_AVAILABLE):
            self._send_json(
                503,
                {"error": "Local Qwen LLM runtime (MLX or PyTorch/Transformers) is not installed on this server."},
            )
            return

        try:
            resolved_adapter = self._resolve_adapter(adapter_name)
        except ValueError as err:
            self._send_json(400, {"error": str(err)})
            return

        model, tokenizer = get_llm_model(
            adapter_path=str(resolved_adapter) if resolved_adapter else None
        )
        prompt = tokenizer.apply_chat_template(
            [
                {"role": "system", "content": system_prompt or "You are a helpful educational AI assistant."},
                {"role": "user", "content": user_prompt},
            ],
            tokenize=False,
            add_generation_prompt=True,
        )

        if MLX_AVAILABLE:
            from DocExtract import mlx_generate
            output_text = mlx_generate(
                model,
                tokenizer,
                prompt=prompt,
                max_tokens=max_tokens,
                verbose=False,
            ).strip()
            engine = "qwen-mlx"
        else:
            import torch
            inputs = tokenizer(prompt, return_tensors="pt").to(model.device)
            with torch.no_grad():
                outputs = model.generate(**inputs, max_new_tokens=max_tokens, do_sample=False)
            output_text = tokenizer.decode(
                outputs[0][inputs.input_ids.shape[1]:],
                skip_special_tokens=True,
            ).strip()
            adapter_label = resolved_adapter.name if resolved_adapter else "base"
            engine = f"qwen-transformers:{adapter_label}"

        self._send_json(200, {"content": output_text, "source": engine})

    def _open_platform_db(self) -> sqlite3.Connection:
        PLATFORM_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(PLATFORM_DB_PATH), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _handle_db_execute(self, body: dict):
        sql = body.get("sql")
        args = body.get("args", [])
        if not isinstance(sql, str) or not sql.strip():
            self._send_json(400, {"error": "sql string is required."})
            return
        if not isinstance(args, (list, dict)):
            self._send_json(400, {"error": "args must be a list or object."})
            return

        with _DB_LOCK:
            conn = self._open_platform_db()
            try:
                cursor = conn.execute(sql, args)
                if cursor.description is not None:
                    columns = [col[0] for col in cursor.description]
                    rows = [dict(row) for row in cursor.fetchall()]
                else:
                    columns = []
                    rows = []
                conn.commit()
                self._send_json(
                    200,
                    {
                        "columns": columns,
                        "rows": rows,
                        "rowsAffected": cursor.rowcount if cursor.rowcount is not None else 0,
                        "lastInsertRowid": cursor.lastrowid,
                    },
                )
            except sqlite3.Error as err:
                conn.rollback()
                self._send_json(400, {"error": str(err)})
            finally:
                conn.close()

    def _handle_db_execute_multiple(self, body: dict):
        sql = body.get("sql")
        if not isinstance(sql, str) or not sql.strip():
            self._send_json(400, {"error": "sql string is required."})
            return

        with _DB_LOCK:
            conn = self._open_platform_db()
            try:
                conn.executescript(sql)
                conn.commit()
                self._send_json(200, {"ok": True})
            except sqlite3.Error as err:
                conn.rollback()
                self._send_json(400, {"error": str(err)})
            finally:
                conn.close()

    def do_POST(self):
        if not self._is_authorized():
            self._send_json(401, {"error": "Unauthorized: invalid or missing Bearer token"})
            return

        try:
            body = self._read_json_body()
        except OverflowError as err:
            self._send_json(413, {"error": str(err)})
            return
        except (ValueError, json.JSONDecodeError) as err:
            self._send_json(400, {"error": str(err)})
            return

        try:
            if self.path == "/api/db/execute":
                self._handle_db_execute(body)
            elif self.path == "/api/db/execute-multiple":
                self._handle_db_execute_multiple(body)
            elif self.path == "/api/ingest/file":
                self._handle_ingest_file(body)
            elif self.path == "/api/ingest/youtube":
                self._handle_ingest_youtube(body)
            elif self.path == "/api/ai/chat":
                self._handle_ai_chat(body)
            elif self.path == "/api/extract":
                text = body.get("text", "")
                adapter_name = body.get("adapter")

                if not isinstance(text, str) or not text.strip():
                    self._send_json(400, {"error": "No text provided"})
                    return

                try:
                    resolved_adapter = self._resolve_adapter(adapter_name)
                except ValueError as err:
                    self._send_json(400, {"error": str(err)})
                    return

                pairs = []
                source = "heuristic"
                if MLX_AVAILABLE or TRANSFORMERS_AVAILABLE:
                    try:
                        adapter_label = resolved_adapter.name if resolved_adapter else "base"
                        pairs = extract_pairs_with_llm(
                            text,
                            adapter_path=str(resolved_adapter) if resolved_adapter else None,
                        )
                        if not pairs:
                            pairs = extract_pairs_heuristic(text)
                        source = "qwen-mlx" if MLX_AVAILABLE else f"qwen-transformers:{adapter_label}"
                    except Exception:
                        pairs = extract_pairs_heuristic(text)
                else:
                    pairs = extract_pairs_heuristic(text)

                if not pairs:
                    pairs = [("Summary / Core Concept", text.strip()[:400] + "...")]

                cards = [{"front": q, "back": a} for (q, a) in pairs]
                self._send_json(200, {"cards": cards, "source": source})
            else:
                self._send_json(404, {"error": "Endpoint not found"})
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as e:
            self._send_json(500, {"error": str(e)})

    def log_message(self, format, *args):
        print(f"[Server] {self.address_string()} - {format % args}")


def run_server():
    ThreadingHTTPServer.allow_reuse_address = True
    server_address = ("127.0.0.1", PORT)
    httpd = ThreadingHTTPServer(server_address, FlashcardAPIHandler)
    print("=" * 60)
    print(f" Flashcard Local API Bridge listening on http://127.0.0.1:{PORT}")
    print(f" MarkItDown Available:       {MARKITDOWN_AVAILABLE}")
    print(f" PyMuPDF Available:          {PYMUPDF_AVAILABLE}")
    print(f" YouTube Transcripts Ready:  {YOUTUBE_TRANSCRIPT_AVAILABLE}")
    print(f" MLX Qwen 2.5 3B Available:  {MLX_AVAILABLE}")
    print(f" Transformers Available:     {TRANSFORMERS_AVAILABLE}")
    print("=" * 60)

    if MLX_AVAILABLE or TRANSFORMERS_AVAILABLE:
        try:
            print("[Server] Warming up Qwen 2.5 3B model into GPU memory...")
            get_llm_model()
            print("[Server] Model ready for incoming requests!")
        except Exception as e:
            print(f"[Server] Note: Model warmup skipped: {e}")

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server...")
        httpd.server_close()


if __name__ == "__main__":
    run_server()

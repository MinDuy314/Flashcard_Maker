#!/usr/bin/env python3
"""
Lightweight Local HTTP API Server bridging Next.js to DocExtract.py (Qwen 2.5 3B).
Supports Apple Silicon MLX (Mac) & PyTorch/CUDA (Windows/Linux).

Runs with zero external web dependencies using standard library http.server.
"""

import hmac
import json
import os
import sys
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
ADAPTERS_ROOT = (ROOT_DIR / "outputs" / "loso_adapters").resolve()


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

# Auto-re-execute inside local .venv if launched using system Python (Cross-platform)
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

# Import extraction logic from DocExtract.py in the same directory
try:
    from DocExtract import (
        extract_pairs_with_llm,
        extract_pairs_heuristic,
        MLX_AVAILABLE,
        TRANSFORMERS_AVAILABLE,
    )
except ImportError:
    print("[Error] Could not import DocExtract.py. Make sure you run from the project root.")
    sys.exit(1)

PORT = 8000


class FlashcardAPIHandler(BaseHTTPRequestHandler):
    def _send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def _send_json(self, status_code: int, payload: dict):
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode("utf-8"))

    def _is_authorized(self) -> bool:
        if not BACKEND_API_SECRET:
            return True
        auth_header = self.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return False
        token = auth_header[len("Bearer "):].strip()
        return hmac.compare_digest(token, BACKEND_API_SECRET)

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

            resp = {
                "status": "healthy",
                "auth_required": bool(BACKEND_API_SECRET),
                "mlx_available": MLX_AVAILABLE,
                "transformers_available": TRANSFORMERS_AVAILABLE,
                "model": active_model,
                "available_adapters": adapters,
                "platform": sys.platform
            }
            self._send_json(200, resp)
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        if self.path == "/api/extract":
            if not self._is_authorized():
                self._send_json(401, {"error": "Unauthorized: invalid or missing Bearer token"})
                return

            content_length = int(self.headers.get("Content-Length", 0))
            if content_length == 0:
                self._send_json(400, {"error": "Empty request body"})
                return

            try:
                body_raw = self.rfile.read(content_length).decode("utf-8")
                body = json.loads(body_raw)
                text = body.get("text", "")
                adapter_name = body.get("adapter")

                if not text.strip():
                    self._send_json(400, {"error": "No text provided"})
                    return

                try:
                    resolved_adapter = self._resolve_adapter(adapter_name)
                except ValueError as err:
                    self._send_json(400, {"error": str(err)})
                    return

                # Perform extraction
                pairs = []
                source = "heuristic"
                if MLX_AVAILABLE or TRANSFORMERS_AVAILABLE:
                    try:
                        backend_name = "MLX" if MLX_AVAILABLE else "PyTorch/Transformers"
                        adapter_label = resolved_adapter.name if resolved_adapter else "base"
                        print(f"[API] Processing extraction with Qwen 2.5 3B ({backend_name}, adapter={adapter_label})...")
                        pairs = extract_pairs_with_llm(
                            text,
                            adapter_path=str(resolved_adapter) if resolved_adapter else None,
                        )
                        if not pairs:
                            print("[API] LLM returned no structured pairs, falling back to heuristics...")
                            pairs = extract_pairs_heuristic(text)
                        source = "qwen-mlx" if MLX_AVAILABLE else f"qwen-transformers:{adapter_label}"
                    except Exception as err:
                        print(f"[API] LLM inference error: {err}. Falling back to heuristics...")
                        pairs = extract_pairs_heuristic(text)
                else:
                    print(f"[API] No LLM engine detected. Using heuristic extraction...")
                    pairs = extract_pairs_heuristic(text)

                if not pairs:
                    # Guarantee at least 1 card so the deck is never empty
                    pairs = [("Summary / Core Concept", text.strip()[:400] + "...")]

                cards = [{"front": q, "back": a} for (q, a) in pairs]
                self._send_json(200, {"cards": cards, "source": source})

            except (BrokenPipeError, ConnectionResetError):
                print("[Server] Client disconnected before response could be sent.")
                return
            except Exception as e:
                print(f"[Server] Error handling request: {e}")
                try:
                    self.send_response(500)
                    self.send_header("Content-Type", "application/json")
                    self._send_cors_headers()
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": str(e)}).encode("utf-8"))
                except (BrokenPipeError, ConnectionResetError):
                    pass
        else:
            self.send_response(404)
            self.end_headers()

    def log_message(self, format, *args):
        # Clean logging
        print(f"[Server] {self.address_string()} - {format % args}")


def run_server():
    HTTPServer.allow_reuse_address = True
    server_address = ("127.0.0.1", PORT)
    httpd = HTTPServer(server_address, FlashcardAPIHandler)
    print("=" * 60)
    print(f" Flashcard Local API Bridge listening on http://127.0.0.1:{PORT}")
    print(f" MLX Qwen 2.5 3B Available: {MLX_AVAILABLE}")
    print(f" Transformers Available:    {TRANSFORMERS_AVAILABLE}")
    print(f" Health check: http://127.0.0.1:{PORT}/health")
    print("=" * 60)

    # Pre-load the model into GPU memory so subsequent requests are fast
    if MLX_AVAILABLE or TRANSFORMERS_AVAILABLE:
        try:
            from DocExtract import get_llm_model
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

#!/usr/bin/env python3
"""
Lightweight Local HTTP API Server bridging Next.js to DocExtract.py (Qwen 2.5 3B).
Supports Apple Silicon MLX (Mac) & PyTorch/CUDA (Windows/Linux).

Runs with zero external web dependencies using standard library http.server.
"""

import json
import os
import sys
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path

# Auto-re-execute inside local .venv if launched using system Python (Cross-platform)
_venv_dir = Path(__file__).resolve().parent / ".venv"
_venv_python = _venv_dir / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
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

    def do_OPTIONS(self):
        self.send_response(204)
        self._send_cors_headers()
        self.end_headers()

    def do_GET(self):
        if self.path == "/health" or self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self._send_cors_headers()
            self.end_headers()
            active_model = "heuristic_fallback"
            if MLX_AVAILABLE:
                active_model = "mlx-community/Qwen2.5-3B-Instruct-4bit"
            elif TRANSFORMERS_AVAILABLE:
                active_model = "Qwen/Qwen2.5-3B-Instruct"

            resp = {
                "status": "healthy",
                "mlx_available": MLX_AVAILABLE,
                "transformers_available": TRANSFORMERS_AVAILABLE,
                "model": active_model,
                "platform": sys.platform
            }
            self.wfile.write(json.dumps(resp).encode("utf-8"))
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        if self.path == "/api/extract":
            content_length = int(self.headers.get("Content-Length", 0))
            if content_length == 0:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"error": "Empty request body"}).encode("utf-8"))
                return

            try:
                body_raw = self.rfile.read(content_length).decode("utf-8")
                body = json.loads(body_raw)
                text = body.get("text", "")

                if not text.strip():
                    self.send_response(400)
                    self.send_header("Content-Type", "application/json")
                    self._send_cors_headers()
                    self.end_headers()
                    self.wfile.write(json.dumps({"error": "No text provided"}).encode("utf-8"))
                    return

                # Perform extraction
                pairs = []
                source = "heuristic"
                if MLX_AVAILABLE or TRANSFORMERS_AVAILABLE:
                    try:
                        backend_name = "MLX" if MLX_AVAILABLE else "PyTorch/Transformers"
                        print(f"[API] Processing extraction with Qwen 2.5 3B ({backend_name})...")
                        pairs = extract_pairs_with_llm(text)
                        if not pairs:
                            print("[API] LLM returned no structured pairs, falling back to heuristics...")
                            pairs = extract_pairs_heuristic(text)
                        source = "qwen-mlx" if MLX_AVAILABLE else "qwen-transformers"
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

                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self._send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"cards": cards, "source": source}).encode("utf-8"))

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

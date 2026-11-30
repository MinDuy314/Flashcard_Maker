#!/usr/bin/env python3
"""
Unified Application Launcher for Flashcard Maker.
Starts both the Python backend and Next.js frontend with a single command.

Usage:
    python start.py
"""

import os
import sys
import time
import signal
import subprocess
import webbrowser
from pathlib import Path
import urllib.request

ROOT_DIR = Path(__file__).resolve().parent
WEB_DIR = ROOT_DIR / "web"

# Cross-platform venv detection
_venv_dir = ROOT_DIR / ".venv"
_venv_python = next(
    (p for p in (_venv_dir / "Scripts/python.exe", _venv_dir / "python.exe", _venv_dir / "bin/python") if p.exists()),
    _venv_dir / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python"),
)
PYTHON_EXE = str(_venv_python) if _venv_python.exists() else sys.executable


def is_port_ready(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=1) as response:
            return response.status in (200, 304)
    except Exception:
        return False


def main():
    print("=" * 60)
    print(" 🚀 Launching Flashcard Maker (Backend + Frontend)")
    print(f" 🐍 Python Engine: {PYTHON_EXE}")
    print("=" * 60)

    # 1. Start Python API Server (Qwen / DocExtract bridge)
    print("\n[1/3] Starting Local Qwen API Server on http://127.0.0.1:8000...")
    api_proc = subprocess.Popen(
        [PYTHON_EXE, "api_server.py"],
        cwd=str(ROOT_DIR),
    )

    # 2. Start Next.js Web Frontend
    print("[2/3] Starting Next.js Web Frontend on http://localhost:3000...")
    npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
    web_proc = subprocess.Popen(
        [npm_cmd, "run", "dev"],
        cwd=str(WEB_DIR),
    )

    procs = [api_proc, web_proc]

    def shutdown(sig=None, frame=None):
        print("\n\n🛑 Shutting down all servers...")
        for p in procs:
            if p.poll() is None:
                p.terminate()
        for p in procs:
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill()
        print("✓ All servers stopped cleanly.")
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    # 3. Wait for Next.js to be ready, then open browser
    print("[3/3] Waiting for frontend to be ready...")
    opened = False
    start_time = time.time()
    while time.time() - start_time < 30:
        if is_port_ready("http://localhost:3000"):
            print("\n" + "=" * 60)
            print(" ✨ Flashcard Maker is live!")
            print(" 👉 Opening http://localhost:3000 in your browser...")
            print(" (Press Ctrl+C in this terminal anytime to stop both servers)")
            print("=" * 60 + "\n")
            webbrowser.open("http://localhost:3000")
            opened = True
            break
        time.sleep(1)

    if not opened:
        print("\n👉 Next.js is starting up. Visit http://localhost:3000 when ready.")

    # Keep parent alive and monitor child processes
    try:
        while True:
            time.sleep(1)
            for p in procs:
                if p.poll() is not None:
                    print(f"[Notice] Process exited (code {p.returncode}).")
                    shutdown()
    except KeyboardInterrupt:
        shutdown()


if __name__ == "__main__":
    main()

@echo off
setlocal enabledelayedexpansion

REM Continuous LOSO Training + Evaluation Loop (runs until Ctrl+C)
REM Usage (from repo root):
REM   training\run_forever.bat

cd /d "%~dp0\.."

set "PY_EXE=.venv\python.exe"
if not exist "%PY_EXE%" (
    if exist ".venv\Scripts\python.exe" (
        set "PY_EXE=.venv\Scripts\python.exe"
    ) else (
        set "PY_EXE=python"
    )
)

set /a RUN=0

:loop
set /a RUN+=1
echo.
echo ============================================================
echo [%date% %time%] Starting LOSO Training Run #!RUN!
echo   Python: %PY_EXE%
echo   Press Ctrl+C anytime to stop.
echo ============================================================

"%PY_EXE%" -u training\train_loso.py
if errorlevel 1 (
    echo [%date% %time%] [Warn] train_loso.py exited with error code !errorlevel!. Retrying in 10s...
    timeout /t 10 /nobreak >nul
    goto loop
)

echo.
echo [%date% %time%] Running eval_loso.py after Run #!RUN!...
"%PY_EXE%" -u training\eval_loso.py
echo [%date% %time%] eval_loso.py finished with exit code !errorlevel!.

goto loop

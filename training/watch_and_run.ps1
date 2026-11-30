param(
    [int]$StopHour = 7,
    [int]$StopMinute = 0,
    [int]$PollSeconds = 30
)

$RootDir = Split-Path -Parent $PSScriptRoot
$VenvPy = Join-Path $RootDir ".venv\python.exe"
$LogFile = Join-Path $RootDir "outputs\watch_and_run.log"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $LogFile) | Out-Null

# Compute next occurrence of StopHour:StopMinute (today if in the future, else tomorrow)
$Now = Get-Date
$StopTime = Get-Date -Hour $StopHour -Minute $StopMinute -Second 0
if ($StopTime -le $Now) {
    $StopTime = $StopTime.AddDays(1)
}

function Write-Log([string]$Msg) {
    $Line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Msg
    Add-Content -Path $LogFile -Value $Line
    Write-Output $Line
}

function Get-ActiveTrainProcesses {
    Get-CimInstance Win32_Process -Filter "Name='python.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match "train_loso\.py" }
}

Write-Log "Watchdog started. Will stop at $($StopTime.ToString('yyyy-MM-dd HH:mm:ss'))."

# 1. Wait for any already-running train_loso.py to finish (or stop at StopTime)
while ($true) {
    $active = @(Get-ActiveTrainProcesses)
    if ($active.Count -eq 0) {
        Write-Log "Existing train_loso.py finished (or none running)."
        break
    }
    if ((Get-Date) -ge $StopTime) {
        Write-Log "Reached stop time ($StopTime). Stopping active train_loso.py processes..."
        foreach ($p in $active) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
        exit 0
    }
    Start-Sleep -Seconds $PollSeconds
}

# Run evaluation for the just-finished run
if ((Get-Date) -lt $StopTime) {
    Write-Log "Running eval_loso.py..."
    & $VenvPy (Join-Path $RootDir "training\eval_loso.py") *>> $LogFile
    Write-Log "eval_loso.py finished with exit code $LASTEXITCODE."
}

# 2. Rerun train_loso.py + eval_loso.py until StopTime
$runCount = 1
while ((Get-Date) -lt $StopTime) {
    $runCount++
    Write-Log "Starting rerun #$runCount of train_loso.py..."
    $proc = Start-Process -FilePath $VenvPy `
        -ArgumentList "training\train_loso.py" `
        -WorkingDirectory $RootDir `
        -PassThru `
        -NoNewWindow `
        -RedirectStandardOutput (Join-Path $RootDir "outputs\rerun_${runCount}_stdout.log") `
        -RedirectStandardError (Join-Path $RootDir "outputs\rerun_${runCount}_stderr.log")

    while (-not $proc.HasExited) {
        if ((Get-Date) -ge $StopTime) {
            Write-Log "Reached stop time ($StopTime). Stopping train_loso.py (PID $($proc.Id))..."
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            Write-Log "Watchdog exiting at 7:00 AM cutoff."
            exit 0
        }
        Start-Sleep -Seconds $PollSeconds
    }

    Write-Log "Rerun #$runCount train_loso.py exited with code $($proc.ExitCode)."
    if ((Get-Date) -ge $StopTime) { break }

    Write-Log "Running eval_loso.py after rerun #$runCount..."
    & $VenvPy (Join-Path $RootDir "training\eval_loso.py") *>> $LogFile
    Write-Log "eval_loso.py finished with exit code $LASTEXITCODE."
}

Write-Log "Reached stop time ($StopTime). Watchdog finished cleanly."

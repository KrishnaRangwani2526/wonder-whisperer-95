# Start Wanderwise AI (backend + frontend)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Find-Executable($names) {
  foreach ($name in $names) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
  }
  return $null
}

function Start-WindowedProcess($executable, $args, $workDir, $title) {
  Write-Host "Starting: $title" -ForegroundColor Cyan
  Start-Process -FilePath $executable -ArgumentList $args -WorkingDirectory $workDir -WindowStyle Normal
}

function Ensure-PythonPackage($pythonExe, $packageName, $requirementsPath) {
  Write-Host "Checking backend Python package: $packageName" -ForegroundColor Cyan
  & $pythonExe -m pip show $packageName > $null 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Installing backend dependencies from $requirementsPath..." -ForegroundColor Yellow
    & $pythonExe -m pip install -r $requirementsPath
    if ($LASTEXITCODE -ne 0) {
      Write-Host "ERROR: Failed to install backend dependencies. See the output above." -ForegroundColor Red
      exit 1
    }
  }
}

$pythonPath = Find-Executable @('py', 'python', 'python3')
$npmPath = Find-Executable @('npm', 'npx')

if (-not $pythonPath) {
  Write-Host "ERROR: Python executable not found on PATH. Install Python or add it to PATH." -ForegroundColor Red
  exit 1
}
if (-not $npmPath) {
  Write-Host "ERROR: npm executable not found on PATH. Install Node.js or add npm to PATH." -ForegroundColor Red
  exit 1
}

$backendDir = Join-Path $root 'backend'
$frontendDir = Join-Path $root 'frontend'
$backendRequirements = Join-Path $backendDir 'requirements.txt'

if (-not (Test-Path $backendDir)) {
  Write-Host "ERROR: Backend directory not found: $backendDir" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path $frontendDir)) {
  Write-Host "ERROR: Frontend directory not found: $frontendDir" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path $backendRequirements)) {
  Write-Host "ERROR: Backend requirements file not found: $backendRequirements" -ForegroundColor Red
  exit 1
}

Ensure-PythonPackage $pythonPath 'uvicorn' $backendRequirements

$backendArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "Set-Location '$backendDir'; & '$pythonPath' -m uvicorn main:app --host 0.0.0.0 --port 8000")
$frontendArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "Set-Location '$frontendDir'; & '$npmPath' run dev -- --host 0.0.0.0 --port 5173")

Start-WindowedProcess 'powershell.exe' $backendArgs $backendDir "Backend (port 8000)"
Start-Sleep -Seconds 2
Start-WindowedProcess 'powershell.exe' $frontendArgs $frontendDir "Frontend (port 5173)"

Write-Host ""
Write-Host "Backend: http://127.0.0.1:8000" -ForegroundColor Yellow
Write-Host "Frontend: http://127.0.0.1:5173" -ForegroundColor Yellow
Write-Host ""
Write-Host "Both processes started. If the backend fails to start, check the new backend window for errors." -ForegroundColor Cyan

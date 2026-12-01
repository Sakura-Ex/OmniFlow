<#
.SYNOPSIS
Prepare the installed runtime for the Windows launcher without starting services.
.PARAMETER NodePath
Node executable used by the launcher.
.PARAMETER CheckOnly
Validate installed dependencies without installing anything.
#>
param(
  [string]$NodePath = (Get-Command node.exe -ErrorAction Stop).Source,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$projectRoot = Split-Path $PSScriptRoot -Parent

function Invoke-Checked([string]$Program, [string[]]$Arguments) {
  <#
  .SYNOPSIS
  Run a native command and throw on a nonzero exit code.
  .PARAMETER Program
  Executable to invoke.
  .PARAMETER Arguments
  Individual command-line arguments passed to the executable.
  #>
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "$Program failed (exit $LASTEXITCODE). See its output above."
  }
}

Push-Location $projectRoot
$exitCode = 0
try {
  $pythonPath = Join-Path $projectRoot '.venv\Scripts\python.exe'
  $vitePath = Join-Path $projectRoot 'node_modules\vite\bin\vite.js'
  if (!(Test-Path -LiteralPath $vitePath)) {
    if ($CheckOnly) { throw 'Frontend dependencies are missing. Run start.bat to install them.' }
    $npmPath = Join-Path (Split-Path $NodePath -Parent) 'node_modules\npm\bin\npm-cli.js'
    if (!(Test-Path -LiteralPath $npmPath)) { throw 'The Node.js installation has no bundled npm. Repair Node.js and try again.' }
    Write-Host 'Installing frontend dependencies...'
    Invoke-Checked $NodePath @($npmPath, 'ci')
  }

  if (!(Test-Path -LiteralPath $pythonPath)) {
    if ($CheckOnly) { throw 'Python environment .venv is missing. Run start.bat to create it.' }
    $pythonCommand = Get-Command py.exe -ErrorAction SilentlyContinue
    $pythonArgs = @('-3')
    if (!$pythonCommand) {
      $pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
      $pythonArgs = @()
    }
    if (!$pythonCommand) { throw 'Python is missing. Install Python 3.11+ and run start.bat again.' }
    Write-Host 'Creating the Python environment...'
    Invoke-Checked $pythonCommand.Source ($pythonArgs + @('-m', 'venv', '.venv'))
  }

  & $pythonPath -m backend.launcher --check
  if ($LASTEXITCODE -eq 42) {
    if ($CheckOnly) { throw 'Backend dependencies need installation. Run start.bat to install them.' }
    Write-Host 'Installing backend dependencies...'
    Invoke-Checked $pythonPath @('-m', 'pip', 'install', '-r', 'backend/requirements.txt')
  } elseif ($LASTEXITCODE -ne 0) {
    throw 'Could not validate .venv. Check that its base Python installation is available.'
  }

  if ($CheckOnly) { Write-Host 'Environment check passed. Ready to run start.bat.' -ForegroundColor Green }
} catch {
  Write-Host "Environment preparation failed: $($_.Exception.Message)" -ForegroundColor Red
  $exitCode = 1
} finally {
  Pop-Location
}
exit $exitCode

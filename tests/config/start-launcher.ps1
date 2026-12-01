<# .SYNOPSIS Exercise the PowerShell dependency bootstrap without changing the installed runtime. #>
param([string]$Launcher, [string]$Scenario)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $Launcher -Parent) -Parent
$initialLocation = (Get-Location).Path
$global:invocations = @()

function global:Test-Python {
  <# .SYNOPSIS Report a simulated Python or dependency check result. #>
  $global:invocations += ($args -join ' ')
  $global:LASTEXITCODE = 0
  if ($args -contains '--check') {
    if ($Scenario -in @('missing-packages', 'install-packages')) { $global:LASTEXITCODE = 42 }
    if ($Scenario -eq 'broken-python') { $global:LASTEXITCODE = 101 }
  }
}
function global:Test-Path {
  <# .SYNOPSIS Report whether the selected runtime executable exists. #>
  param($LiteralPath)
  if ($Scenario -eq 'missing-python' -and $LiteralPath -like '*python.exe') { return $false }
  return $true
}
function global:Get-Command {
  <# .SYNOPSIS Resolve a mock interpreter for the missing environment scenario. #>
  [pscustomobject]@{ Source = 'Test-Python' }
}

Set-Alias -Name (Join-Path $root '.venv\Scripts\python.exe') -Value Test-Python
& $Launcher -NodePath 'test-node' -CheckOnly:($Scenario -ne 'install-packages' -and $Scenario -ne 'missing-python')
$result = [ordered]@{
  exitCode = $LASTEXITCODE
  invocations = @($global:invocations)
  restoredLocation = ((Get-Location).Path -eq $initialLocation)
}
'BOOTSTRAP_RESULT=' + ($result | ConvertTo-Json -Depth 3 -Compress)

<#
.SYNOPSIS
Run the real launcher with simulated system boundaries and emit its effects as JSON.
#>
param([string]$Launcher, [string]$Scenario, [int]$FrontendPort, [string]$Policy, [string]$PreviousUrl)
$ErrorActionPreference = 'Stop'
$root = Split-Path (Split-Path $Launcher -Parent) -Parent
$global:launches = @()
$global:stops = @()
$global:disposed = @()
$global:capturedOrigin = $null
$env:VITE_BACKEND_URL = if ($PreviousUrl -eq 'absent') { $null } else { $PreviousUrl }
$env:OMNIFLOW_ALLOWED_ORIGINS = if ($Policy -eq 'absent') { $null } else { $Policy }
$initialUrl = $env:VITE_BACKEND_URL
$initialPolicy = $env:OMNIFLOW_ALLOWED_ORIGINS
$initialLocation = (Get-Location).Path

# External boundaries are replaced, while the complete production script runs.
function global:Test-Node {
  <#
  .SYNOPSIS
  Return a supported Node.js version and a successful exit code.
  #>
  $global:LASTEXITCODE = 0; 'v24.0.0'
}
function global:Test-Python {
  <#
  .SYNOPSIS
  Report successful Python version and dependency probes.
  #>
  $global:LASTEXITCODE = 0
}
function global:Test-Port {
  <#
  .SYNOPSIS
  Treat the requested TCP port as available for each scenario.
  #>
}
function global:Get-Command {
  <#
  .SYNOPSIS
  Resolve Node.js through the test version command.
  #>
  [pscustomobject]@{ Source = 'Test-Node' }
}
function global:Test-Path {
  <#
  .SYNOPSIS
  Report installed dependencies and files to the launcher.
  #>
  $true
}
function global:New-Item {
  <#
  .SYNOPSIS
  Allow log setup without creating directories in the test workspace.
  #>
}
function global:Start-Sleep {
  <#
  .SYNOPSIS
  Skip readiness polling delay in the simulated runtime.
  #>
}
function global:Read-Host {
  <#
  .SYNOPSIS
  Simulate immediate Enter or an injected console input failure.
  #>
  if ($Scenario -eq 'input-failure') { throw 'input failed' }
  ''
}
function global:Start-Process {
  <#
  .SYNOPSIS
  Capture each launch and its environment, or inject a selected startup error.
  #>
  param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle, [switch]$PassThru, $RedirectStandardOutput, $RedirectStandardError)
  $kind = if ($FilePath -like '*python.exe') { 'backend' } else { 'frontend' }
  $global:launches += [pscustomobject]@{ kind = $kind; origins = $env:OMNIFLOW_ALLOWED_ORIGINS; backendUrl = $env:VITE_BACKEND_URL; arguments = $ArgumentList }
  if ($Scenario -eq "$kind-failure") { throw "Failed $kind" }
  if ($kind -eq 'backend') { $global:capturedOrigin = $env:OMNIFLOW_ALLOWED_ORIGINS }
  $process = [pscustomobject]@{ Id = $global:launches.Count; HasExited = $false }
  $process | Add-Member ScriptMethod Refresh { if ($Scenario -eq 'cleanup-failure' -and $this.Id -eq 1 -and $global:launches.Count -eq 2) { throw 'Refresh failed' } }
  $process | Add-Member ScriptMethod Dispose { $global:disposed += $this.Id }
  $process
}
function global:Stop-Process {
  <#
  .SYNOPSIS
  Record the process ID the launcher attempts to stop.
  #>
  param($Id, $ErrorAction); $global:stops += $Id
}
function global:Invoke-WebRequest {
  <#
  .SYNOPSIS
  Supply readiness text and simulate exact-origin CORS preflight checks.
  #>
  param($Uri, $Method, $Headers, [switch]$UseBasicParsing, $TimeoutSec)
  if ($Method -eq 'Options') {
    $allowed = @($global:capturedOrigin.Split(',') | ForEach-Object { $_.Trim() })
    if ($allowed -cnotcontains $Headers.Origin) { throw '400 Disallowed CORS origin' }
    return [pscustomobject]@{ StatusCode = 200; Headers = @{ 'Access-Control-Allow-Origin' = $Headers.Origin } }
  }
  [pscustomobject]@{ StatusCode = 200; Content = 'OmniFlow Backend <title>OmniFlow</title>' }
}
Set-Alias -Name Assert-PortAvailable -Value Test-Port
Set-Alias -Name (Join-Path $root '.venv\Scripts\python.exe') -Value Test-Python
& $Launcher -FrontendPort $FrontendPort -BackendPort 17998 -NoBrowser
$result = [ordered]@{
  exitCode = $LASTEXITCODE
  launches = @($global:launches)
  stops = @($global:stops)
  disposed = @($global:disposed)
  restoredUrl = ($env:VITE_BACKEND_URL -ceq $initialUrl)
  restoredPolicy = ($env:OMNIFLOW_ALLOWED_ORIGINS -ceq $initialPolicy)
  restoredLocation = ((Get-Location).Path -eq $initialLocation)
}
'LAUNCHER_RESULT=' + ($result | ConvertTo-Json -Depth 5 -Compress)

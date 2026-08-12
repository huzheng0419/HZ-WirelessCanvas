param(
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BackendDir = Join-Path $ProjectRoot 'backend'
$BootstrapScript = Join-Path $PSScriptRoot 'bootstrap-local-env.ps1'
$FrontendUrl = 'http://127.0.0.1:11422'
$BackendUrl = 'http://127.0.0.1:18766/api/status'

function Write-Step([string]$Message) {
  Write-Host "[dev] $Message"
}

function Test-Url([string]$Url) {
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
    return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500)
  } catch {
    return $false
  }
}

function Wait-Url([string]$Url, [string]$Label, [int]$Seconds) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-Url $Url) {
      Write-Step "$Label is ready."
      return $true
    }
    Start-Sleep -Milliseconds 800
  }
  return $false
}

function Release-Port([int]$Port) {
  $pids = @()
  $lines = netstat -ano | Select-String -Pattern ":$Port .*LISTENING"
  foreach ($line in $lines) {
    $parts = ($line.Line -split '\s+') | Where-Object { $_ }
    if ($parts.Count -gt 0) {
      $pids += [int]$parts[-1]
    }
  }

  $pids = $pids | Sort-Object -Unique
  if (-not $pids) {
    Write-Step "Port $Port is free."
    return
  }

  foreach ($pid in $pids) {
    Write-Step "Stopping PID $pid on port $Port ..."
    Stop-Process -Id $pid -Force -ErrorAction SilentlyContinue
  }
}

function Start-CmdWindow([string]$Title, [string]$WorkDir, [string]$Command) {
  $cmd = "title $Title && cd /d `"$WorkDir`" && $Command"
  Start-Process -FilePath 'cmd.exe' -ArgumentList @('/k', $cmd) | Out-Null
}

Set-Location $ProjectRoot

Write-Host '=================================================='
Write-Host 'T8 Penguin Canvas Dev Launcher'
Write-Host '=================================================='
Write-Step "Project: $ProjectRoot"

$envInfo = & $BootstrapScript

if ($CheckOnly) {
  Write-Step 'Environment check passed.'
  exit 0
}

Write-Step 'Releasing ports 11422 and 18766 if needed...'
Release-Port 11422
Release-Port 18766

$NpmCmd = $envInfo.NpmCmd
$BackendCommand = "call `"$NpmCmd`" start"
$FrontendCommand = "call `"$NpmCmd`" run dev:vite"

Write-Step 'Starting backend and frontend windows...'
Start-CmdWindow 'T8 Backend' $BackendDir $BackendCommand
Start-Sleep -Seconds 2
Start-CmdWindow 'T8 Frontend' $ProjectRoot $FrontendCommand

if (-not (Wait-Url $BackendUrl 'Backend' 45)) {
  throw 'Backend did not become ready. Check the T8 Backend window.'
}

if (-not (Wait-Url $FrontendUrl 'Frontend' 45)) {
  throw 'Frontend did not become ready. Check the T8 Frontend window.'
}

Write-Step "Opening browser: $FrontendUrl"
Start-Process $FrontendUrl | Out-Null

Write-Host ''
Write-Step 'Done. Keep the two service windows open while using the canvas.'
Start-Sleep -Seconds 3

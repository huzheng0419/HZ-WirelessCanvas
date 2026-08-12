param(
  [switch]$CheckOnly,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BackendDir = Join-Path $ProjectRoot 'backend'
$BootstrapScript = Join-Path $PSScriptRoot 'bootstrap-local-env.ps1'
$ServiceLauncher = Join-Path $PSScriptRoot 'start-service.cjs'
$FrontendUrl = 'http://127.0.0.1:18766'
$BackendStatusUrl = 'http://127.0.0.1:18766/api/status'

function Write-Step([string]$Message) {
  Write-Host "[canvas] $Message"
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

  foreach ($processId in $pids) {
    Write-Step "Stopping PID $processId on port $Port ..."
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  }
}

function Start-LoggedProcess([string]$Name, [string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory, [string]$NodeExe) {
  $output = & $NodeExe $ServiceLauncher $Name $WorkingDirectory $FilePath @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Could not start $Name."
  }
  foreach ($line in $output) {
    Write-Step $line
  }
}

Set-Location $ProjectRoot

Write-Host '=================================================='
Write-Host 'T8 Penguin Canvas Launcher'
Write-Host '=================================================='
Write-Step "Project: $ProjectRoot"

$envInfo = & $BootstrapScript
$NodeExe = $envInfo.NodeExe

if ($CheckOnly) {
  Write-Step 'Environment check passed.'
  exit 0
}

Write-Step 'Releasing old canvas service on port 18766 ...'
Release-Port 18766

$BackendEntry = Join-Path $BackendDir 'src\server.js'

if (-not (Test-Url $BackendStatusUrl)) {
  Write-Step 'Starting backend ...'
  Start-LoggedProcess 'backend' $NodeExe @($BackendEntry) $BackendDir $NodeExe
} else {
  Write-Step 'Backend is already running.'
}

if (-not (Wait-Url $BackendStatusUrl 'Backend' 45)) {
  throw 'Backend did not become ready. Check the backend log.'
}

if (-not (Wait-Url $FrontendUrl 'Canvas page' 60)) {
  throw 'Canvas page did not become ready. Check the frontend log.'
}

if (-not $NoBrowser) {
  Write-Step "Opening browser: $FrontendUrl"
  Start-Process $FrontendUrl | Out-Null
}

Write-Host ''
Write-Step 'Done. You can close this launcher window; keep the backend/frontend processes running.'
Start-Sleep -Seconds 3

param(
  [Parameter(Mandatory = $true)][string]$AppDir,
  [Parameter(Mandatory = $true)][string]$NodeExe
)

$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath $AppDir).Path
if (-not $app.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
  $app += [System.IO.Path]::DirectorySeparatorChar
}

$tmpDir = Join-Path $app 'tmp'
$logDir = Join-Path $app 'logs'
New-Item -ItemType Directory -Force -Path $tmpDir, $logDir | Out-Null

$pidFile = Join-Path $tmpDir 't8-backend.pid'
$outLog = Join-Path $logDir 'backend.log'
$errLog = Join-Path $logDir 'backend.err.log'
$backendDir = Join-Path $app 'backend'
$patchFile = Join-Path $app 'scripts\proxy-compat-patch.cjs'
$serverFile = Join-Path $app 'backend\src\server.js'

$env:HOST = '0.0.0.0'

$arguments = @(
  '--require',
  $patchFile,
  $serverFile
)

$p = Start-Process `
  -FilePath $NodeExe `
  -ArgumentList $arguments `
  -WorkingDirectory $backendDir `
  -WindowStyle Hidden `
  -RedirectStandardOutput $outLog `
  -RedirectStandardError $errLog `
  -PassThru

if (-not $p) { throw 'Failed to start backend process.' }

Set-Content -LiteralPath $pidFile -Value $p.Id -Encoding ASCII
Write-Output $p.Id

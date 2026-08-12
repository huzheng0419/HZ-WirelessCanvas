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
$cmdFile = Join-Path $tmpDir 'run-backend-hidden.cmd'

$cmdContent = @"
@echo off
set "HOST=0.0.0.0"
cd /d "$backendDir"
"$NodeExe" --require "$patchFile" "$serverFile" 1>> "$outLog" 2>> "$errLog"
"@
[System.IO.File]::WriteAllText($cmdFile, $cmdContent, [System.Text.Encoding]::ASCII)

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $cmdFile
$psi.WorkingDirectory = $backendDir
$psi.UseShellExecute = $true
$psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden

$p = [System.Diagnostics.Process]::Start($psi)
if (-not $p) { throw 'Failed to start backend process.' }

Set-Content -LiteralPath $pidFile -Value $p.Id -Encoding ASCII
Write-Output $p.Id

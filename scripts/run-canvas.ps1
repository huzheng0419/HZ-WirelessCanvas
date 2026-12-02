param(
  [switch]$CheckOnly,
  [switch]$NoBrowser,
  [switch]$ForceBuild
)

$ErrorActionPreference = 'Stop'

# NOTE: keep this file ASCII-only. Windows PowerShell 5.1 decodes a .ps1 without a BOM
# as ANSI, so non-ASCII comments turn into mojibake and can break parsing.

# PS 5.1 Invoke-WebRequest spams the progress stream ("reading web response / bytes: 0")
# and can stall on it. Turn progress off entirely.
$ProgressPreference = 'SilentlyContinue'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$BackendDir = Join-Path $ProjectRoot 'backend'
$BootstrapScript = Join-Path $PSScriptRoot 'bootstrap-local-env.ps1'
$ServiceLauncher = Join-Path $PSScriptRoot 'start-service.cjs'
$FrontendUrl = 'http://127.0.0.1:18766'
$BackendStatusUrl = 'http://127.0.0.1:18766/api/status'
$DistIndex = Join-Path $ProjectRoot 'dist\index.html'

$script:Clock = [Diagnostics.Stopwatch]::StartNew()

function Write-Step([string]$Message) {
  $t = [math]::Round($script:Clock.Elapsed.TotalSeconds, 1)
  Write-Host ("[canvas +{0,5:N1}s] {1}" -f $t, $Message)
}

function Test-Url([string]$Url) {
  # Do NOT use Invoke-WebRequest here. On this machine it stalled while waiting for the
  # response (progress stream looping on "reading web response / bytes: 0") and even
  # -TimeoutSec 2 did not help, so the Wait-Url loop never exited and the
  # Start-Process for the browser was never reached (observed: stuck > 5 minutes).
  # curl.exe with -m has a hard timeout and always returns.
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (Test-Path $curl) {
    try {
      $code = & $curl -s -o NUL -m 3 -w '%{http_code}' $Url 2>$null
      if (-not $code) { return $false }
      $n = 0
      if (-not [int]::TryParse(([string]$code).Trim(), [ref]$n)) { return $false }
      return ($n -ge 200 -and $n -lt 500)
    } catch {
      return $false
    }
  }

  # Fallback when curl is unavailable: only probe the port. No status code, but no hang.
  try {
    $uri = [System.Uri]$Url
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect($uri.Host, $uri.Port, $null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(1500)) { $client.Close(); return $false }
    $client.EndConnect($async)
    $client.Close()
    return $true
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
    Start-Sleep -Milliseconds 500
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

# Spawns a detached service through start-service.cjs (logs go to tmp\<name>.out|err.log).
# Named parameters on purpose: the previous positional call passed $NodeExe as the
# "FilePath" and the script path as an "argument"; it only worked because
# start-service.cjs maps its 3rd arg to the executable and the rest to argv.
function Start-LoggedProcess {
  param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$Command,
    [string[]]$Arguments = @(),
    [Parameter(Mandatory = $true)][string]$WorkingDirectory,
    [Parameter(Mandatory = $true)][string]$NodePath
  )

  $output = & $NodePath $ServiceLauncher $Name $WorkingDirectory $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Could not start $Name."
  }
  foreach ($line in $output) {
    Write-Step $line
  }
}

function Show-LogTail([string]$Name, [int]$Lines = 15) {
  $log = Join-Path $ProjectRoot "tmp\$Name.err.log"
  if (Test-Path $log) {
    $tail = Get-Content -LiteralPath $log -Tail $Lines -ErrorAction SilentlyContinue
    if ($tail) {
      Write-Host "----- tmp\$Name.err.log (tail) -----"
      $tail | ForEach-Object { Write-Host $_ }
      Write-Host '------------------------------------'
    }
  }
}

# Remove-Item -Recurse is painfully slow on trees with tens of thousands of entries
# (measured: 65s for a 61MB dist\). The .NET call does the same in a couple of seconds.
function Remove-Tree([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  try {
    [System.IO.Directory]::Delete($Path, $true)
  } catch {
    Remove-Item -LiteralPath $Path -Recurse -Force -ErrorAction SilentlyContinue
  }
  return (Test-Path $Path)
}

# Runs a native command and returns its exit code.
#
# Why this wrapper exists: vite writes progress ("transforming...", the Browserslist nag)
# to stderr, and PowerShell 5.1 turns EVERY stderr line from a native command into a
# NativeCommandError record. With $ErrorActionPreference = 'Stop' (set at the top of this
# script) that record aborted the build right there - and because the abort happened AFTER
# dist\ had been moved aside, the project was left with no dist\ at all and the backend
# served 404 for the whole UI. Even with 'Continue' a good build ended with a red
# "NativeCommandError" line, which reads like a failure.
#
# So: start the child through .NET directly. With UseShellExecute = $false and no
# redirection the child inherits the console handles, so its stderr never enters
# PowerShell's error stream; we only read the exit code back. Do not "simplify" this to
# `& $Node $Vite build` (the bug above) and do not use Start-Process -NoNewWindow either:
# that one dies here with "Item has already been added. Key in dictionary: 'Path'"
# because this environment carries both Path and PATH.
function Invoke-Native([string]$FilePath, [string[]]$Arguments) {
  $quoted = @()
  foreach ($argument in $Arguments) {
    if ($argument -match '\s') { $quoted += ('"' + $argument + '"') } else { $quoted += $argument }
  }

  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = $FilePath
  $info.Arguments = ($quoted -join ' ')
  $info.WorkingDirectory = $ProjectRoot
  $info.UseShellExecute = $false

  $process = [System.Diagnostics.Process]::Start($info)
  $process.WaitForExit()
  return $process.ExitCode
}

# Runs `tsc -b` then `vite build`. `npm run build` does the same two steps but without the
# heap bump, and tsc -b gets killed with exit 134 (OOM) at the default limit on this box.
function Invoke-FrontendBuild {
  $tsc = Join-Path $ProjectRoot 'node_modules\typescript\bin\tsc'
  $vite = Join-Path $ProjectRoot 'node_modules\vite\bin\vite.js'
  $node = $script:ResolvedNode
  $DistOld = Join-Path $ProjectRoot 'dist.old'

  $previousHeap = $env:NODE_OPTIONS
  $previousBrowserslist = $env:BROWSERSLIST_IGNORE_OLD_DATA
  $env:NODE_OPTIONS = '--max-old-space-size=6144'
  # vite/browserslist nags on stderr about stale caniuse data. Harmless, but on stderr it
  # turned into a NativeCommandError (see Invoke-Native above) and made a good build look
  # broken. Silencing the nag is cheaper than teaching everyone to ignore red text.
  $env:BROWSERSLIST_IGNORE_OLD_DATA = '1'
  try {
    if (Test-Path $tsc) {
      Write-Step 'Type-checking (tsc -b) ...'
      $tscCode = Invoke-Native $node @($tsc, '-b')
      if ($tscCode -ne 0) {
        throw 'Type-check failed. Run `npm run dev` to iterate, fix the errors, then relaunch.'
      }
    }

    # vite empties dist\ with fs.rmSync before writing. On this box that throws
    # EPERM, Permission denied: 'dist\<some dir>' - a different directory every time.
    # Proven: node's fs.rmSync cannot remove directories here even with NODE_OPTIONS
    # cleared (a 61MB staging dir failed), while .NET Directory.Delete removes the very
    # same directory instantly. So the whole problem is "node must not delete dirs".
    # Fix: move dist\ aside, let vite build into a non-existent outDir (emptyDir is then
    # a no-op), then delete the old tree with .NET. Move = rename, no delete at all.
    $hadDist = Test-Path $DistIndex

    if ($hadDist) {
      if (Test-Path $DistOld) { $null = Remove-Tree $DistOld }
      Write-Step 'Moving dist\ to dist.old ...'
      Move-Item -LiteralPath (Join-Path $ProjectRoot 'dist') -Destination $DistOld -Force
    }

    Write-Step 'Building the frontend (vite build) ...'
    $buildCode = Invoke-Native $node @($vite, 'build', '--mode', 'production')

    if ($buildCode -ne 0) {
      throw 'vite build failed. See the error above; the previous dist\ will be restored.'
    }

    if (Test-Path $DistOld) {
      Write-Step 'Removing dist.old ...'
      if (Remove-Tree $DistOld) {
        Write-Step 'Note: dist.old is still locked; it will be cleaned on the next launch.'
      }
    }
  } finally {
    $env:NODE_OPTIONS = $previousHeap
    $env:BROWSERSLIST_IGNORE_OLD_DATA = $previousBrowserslist

    # Safety net: whatever went wrong (throw, Ctrl+C, a warning escalated to an error),
    # never leave the project without dist\. The backend serves dist\, so a missing dist\
    # turns into a 404 on every page with nothing in the log to explain it.
    if (-not (Test-Path $DistIndex) -and (Test-Path $DistOld)) {
      Write-Step 'Restoring dist.old back to dist\ ...'
      if (Test-Path (Join-Path $ProjectRoot 'dist')) {
        $null = Remove-Tree (Join-Path $ProjectRoot 'dist')
      }
      Move-Item -LiteralPath $DistOld -Destination (Join-Path $ProjectRoot 'dist') -Force
    }
  }

  if (-not (Test-Path $DistIndex)) {
    throw 'Build finished but dist\index.html is missing.'
  }
}

# The backend serves dist\, not src\. Without this check the launcher happily serves a
# build from weeks ago and every source change looks like it "did nothing".
# Returns $true when dist\ is usable (up to date, or rebuilt), $false when the rebuild
# failed. Callers decide what to do with a stale build; this function never throws.
function Ensure-FrontendBuild {
  if (Test-Path $DistIndex) {
    if (-not $ForceBuild) {
      $distTime = (Get-Item -LiteralPath $DistIndex).LastWriteTimeUtc
      $watch = @(
        (Join-Path $ProjectRoot 'src'),
        (Join-Path $ProjectRoot 'public'),
        (Join-Path $ProjectRoot 'index.html'),
        (Join-Path $ProjectRoot 'vite.config.ts'),
        (Join-Path $ProjectRoot 'package.json')
      ) | Where-Object { Test-Path $_ }

      $newest = Get-ChildItem -LiteralPath $watch -Recurse -File -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTimeUtc -Descending |
        Select-Object -First 1

      if (-not ($newest -and $newest.LastWriteTimeUtc -gt $distTime)) {
        Write-Step 'Frontend build is up to date.'
        return $true
      }
      Write-Step "Sources newer than dist\index.html (newest: $($newest.Name)). Rebuilding ..."
    } else {
      Write-Step 'Forced rebuild requested.'
    }
  } else {
    Write-Step 'No frontend build found. Building ...'
  }

  try {
    Invoke-FrontendBuild
    return $true
  } catch {
    Write-Step "BUILD FAILED: $($_.Exception.Message)"
    return $false
  }
}

# Snapshot data\ before the app opens. data\ is the only irreplaceable state (canvases,
# director projects) and it has no versioned history: canvas 2 was blanked once and there
# was nothing to roll back to. The per-save auto-save copy is not a backup - it is
# overwritten by the next save.
#
# Runs here, before the backend starts, so the snapshot captures the state the previous
# session left behind; once the UI is up, autosave starts rewriting files immediately.
# Never fatal: a failed backup must not keep the app from starting.
function Invoke-DataBackup {
  $scriptPath = Join-Path $ProjectRoot 'scripts\backup-data.cjs'
  if (-not (Test-Path $scriptPath)) { return }

  # Node writes UTF-8; this console defaults to GBK (code page 936), so every Chinese
  # line came back as unreadable mojibake. It looked like an error when the backup had
  # actually succeeded. Decode native stdout as UTF-8 for the call only.
  $previousEncoding = [Console]::OutputEncoding
  try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $output = & $script:ResolvedNode $scriptPath --quiet --keep 30 2>&1
    $code = $LASTEXITCODE
    foreach ($line in $output) { Write-Step "backup: $line" }
    if ($code -ne 0) {
      Write-Step "WARNING: data backup exited with code $code. Starting anyway."
      return
    }
    Write-Step 'Data backup checked.'
  } catch {
    Write-Step "WARNING: data backup failed ($($_.Exception.Message)). Starting anyway."
  } finally {
    [Console]::OutputEncoding = $previousEncoding
  }
}

Set-Location $ProjectRoot

Write-Host '=================================================='
Write-Host 'T8 Penguin Canvas Launcher'
Write-Host '=================================================='
Write-Step "Project: $ProjectRoot"

$envInfo = & $BootstrapScript
$script:ResolvedNode = $envInfo.NodeExe

if ($CheckOnly) {
  Write-Step 'Environment check passed.'
  exit 0
}

# Stop the service BEFORE rebuilding. The backend serves dist\, and while it runs it
# holds handles on dist\asset-files, so "vite build" fails with
# EPERM, Permission denied: dist\asset-files. Reproduced twice: with the backend up the
# build dies, with it stopped the same build finishes in ~30s.
Write-Step 'Releasing old canvas service on port 18766 ...'
Release-Port 18766

Invoke-DataBackup

$buildOk = Ensure-FrontendBuild
if (-not $buildOk) {
  Write-Host ''
  Write-Step 'WARNING: rebuild failed - starting the backend on the PREVIOUS dist\ instead.'
  Write-Step 'WARNING: the UI may not match src\. Fix the build error above, then relaunch.'
  Write-Host ''
}

$BackendEntry = Join-Path $BackendDir 'src\server.js'

Write-Step 'Starting backend ...'
Start-LoggedProcess -Name 'backend' -Command $script:ResolvedNode -Arguments @($BackendEntry) `
  -WorkingDirectory $BackendDir -NodePath $script:ResolvedNode

if (-not (Wait-Url $BackendStatusUrl 'Backend' 45)) {
  Show-LogTail 'backend'
  throw 'Backend did not become ready. Check tmp\backend.err.log.'
}

if (-not (Wait-Url $FrontendUrl 'Canvas page' 60)) {
  throw 'Canvas page did not become ready.'
}

if (-not $NoBrowser) {
  Write-Step "Opening browser: $FrontendUrl"
  Start-Process $FrontendUrl | Out-Null
}

Write-Host ''
Write-Step "Done in $([math]::Round($script:Clock.Elapsed.TotalSeconds,1))s. The backend keeps running; this window can be closed."
Start-Sleep -Seconds 2

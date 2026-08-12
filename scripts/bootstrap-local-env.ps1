param(
  [switch]$BuildFrontend
)

$ErrorActionPreference = 'Stop'

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {}

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RuntimeRoot = Join-Path $ProjectRoot '.runtime'
$PortableNodeRoot = Join-Path $RuntimeRoot 'node'
$PortableNodeExe = Join-Path $PortableNodeRoot 'node.exe'
$PortableNpmCmd = Join-Path $PortableNodeRoot 'npm.cmd'

function Write-Step([string]$Message) {
  Write-Host "[setup] $Message"
}

function Test-Command([string]$Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Invoke-Npm([string]$WorkingDirectory, [string[]]$Arguments) {
  Push-Location $WorkingDirectory
  try {
    & $script:NpmCmd @Arguments
    if ($LASTEXITCODE -ne 0) {
      throw "npm command failed in $WorkingDirectory"
    }
  } finally {
    Pop-Location
  }
}

function Install-PortableNode {
  Write-Step 'Node.js was not found. Downloading a portable runtime into .runtime/node ...'
  New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null

  $releases = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
  $release = $releases | Where-Object {
    $_.version -like 'v22.*' -and ($_.files -contains 'win-x64')
  } | Select-Object -First 1

  if (-not $release) {
    throw 'Could not find a Node.js 22 win-x64 release from nodejs.org.'
  }

  $version = [string]$release.version
  $zipName = "node-$version-win-x64.zip"
  $downloadUrl = "https://nodejs.org/dist/$version/$zipName"
  $zipPath = Join-Path $RuntimeRoot $zipName
  $extractRoot = Join-Path $RuntimeRoot ('extract-' + [guid]::NewGuid().ToString('N'))

  New-Item -ItemType Directory -Force -Path $extractRoot | Out-Null
  Write-Step "Downloading $version ..."
  Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath

  Write-Step 'Extracting Node.js ...'
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractRoot -Force

  $nodeFolder = Get-ChildItem -LiteralPath $extractRoot -Directory |
    Where-Object { $_.Name -like 'node-*win-x64' } |
    Select-Object -First 1
  if (-not $nodeFolder) {
    throw 'The Node.js archive did not extract correctly.'
  }

  if (Test-Path $PortableNodeRoot) {
    Remove-Item -LiteralPath $PortableNodeRoot -Recurse -Force
  }
  Move-Item -LiteralPath $nodeFolder.FullName -Destination $PortableNodeRoot
  Remove-Item -LiteralPath $extractRoot -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue

  if (-not (Test-Path $PortableNodeExe)) {
    throw 'Portable Node.js installation failed.'
  }
  return $PortableNodeExe
}

function Resolve-NodeRuntime {
  $systemNode = Get-Command node -ErrorAction SilentlyContinue
  $systemNpm = Get-Command npm -ErrorAction SilentlyContinue

  if ($systemNode -and $systemNpm) {
    $nodeExe = [string]$systemNode.Source
    $npmCmd = [string]$systemNpm.Source
    if (-not $npmCmd) { $npmCmd = 'npm' }
    return [pscustomobject]@{
      NodeExe = $nodeExe
      NpmCmd = $npmCmd
      Runtime = 'system'
    }
  }

  if (-not (Test-Path $PortableNodeExe) -or -not (Test-Path $PortableNpmCmd)) {
    $null = Install-PortableNode
  }

  return [pscustomobject]@{
    NodeExe = $PortableNodeExe
    NpmCmd = $PortableNpmCmd
    Runtime = 'portable'
  }
}

function Ensure-RootDependencies {
  $sentinel = Join-Path $ProjectRoot 'node_modules\vite\bin\vite.js'
  if (Test-Path $sentinel) {
    Write-Step 'Root dependencies already exist.'
    return
  }

  Write-Step 'Installing root dependencies with npm ci ...'
  Invoke-Npm $ProjectRoot @('ci', '--no-fund', '--no-audit')
}

function Ensure-BackendDependencies {
  $sentinel = Join-Path $ProjectRoot 'backend\node_modules\express\package.json'
  if (Test-Path $sentinel) {
    Write-Step 'Backend dependencies already exist.'
    return
  }

  Write-Step 'Installing backend dependencies with npm ci ...'
  Invoke-Npm (Join-Path $ProjectRoot 'backend') @('ci', '--no-fund', '--no-audit')
}

function Ensure-FrontendBuild {
  $distIndex = Join-Path $ProjectRoot 'dist\index.html'
  if ((Test-Path $distIndex) -and -not $BuildFrontend) {
    Write-Step 'Frontend build already exists.'
    return
  }

  Write-Step 'Building the frontend ...'
  Invoke-Npm $ProjectRoot @('run', 'build')
}

Set-Location $ProjectRoot

Write-Host '=================================================='
Write-Host 'T8 Penguin Canvas Environment Bootstrap'
Write-Host '=================================================='
Write-Step "Project: $ProjectRoot"

$runtime = Resolve-NodeRuntime
$script:NodeExe = $runtime.NodeExe
$script:NpmCmd = $runtime.NpmCmd
Write-Step "Using $($runtime.Runtime) Node.js: $($runtime.NodeExe)"

Ensure-RootDependencies
Ensure-BackendDependencies

if ($BuildFrontend -or -not (Test-Path (Join-Path $ProjectRoot 'dist\index.html'))) {
  Ensure-FrontendBuild
}

Write-Host ''
Write-Step 'Environment is ready.'

[pscustomobject]@{
  ProjectRoot = $ProjectRoot
  NodeExe = $runtime.NodeExe
  NpmCmd = $runtime.NpmCmd
  Runtime = $runtime.Runtime
  PortableNodeRoot = $PortableNodeRoot
  FrontendBuilt = (Test-Path (Join-Path $ProjectRoot 'dist\index.html'))
}

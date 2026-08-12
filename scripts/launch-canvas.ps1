param(
  [switch]$CheckOnly,
  [switch]$NoBrowser
)

& (Join-Path $PSScriptRoot 'run-canvas.ps1') @PSBoundParameters

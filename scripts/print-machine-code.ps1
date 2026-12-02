# 在目标电脑上直接算出 HZ Wireless Canvas 的机器码（与 electron/license.cjs 完全同算法）
# 用法： powershell -NoProfile -ExecutionPolicy Bypass -File print-machine-code.ps1
$ErrorActionPreference = 'SilentlyContinue'

function Normalize-Text($value) {
  if ($null -eq $value) { return '' }
  return (([string]$value) -replace '\s+', ' ').Trim().ToLowerInvariant()
}

$Arch = switch ($env:PROCESSOR_ARCHITECTURE) {
  'AMD64' { 'x64' }
  'ARM64' { 'arm64' }
  'x86'   { 'ia32' }
  default { 'unknown' }
}

$MachineGuid = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Cryptography' -Name MachineGuid).MachineGuid
$SystemUuid  = (Get-CimInstance Win32_ComputerSystemProduct).UUID
$BoardSerial = (Get-CimInstance Win32_BaseBoard).SerialNumber
$BiosSerial  = (Get-CimInstance Win32_BIOS).SerialNumber
$HostName    = [System.Net.Dns]::GetHostName()

$Parts = [ordered]@{
  hostname        = Normalize-Text $HostName
  machineGuid     = Normalize-Text $MachineGuid
  systemUuid      = Normalize-Text $SystemUuid
  baseBoardSerial = Normalize-Text $BoardSerial
  biosSerial      = Normalize-Text $BiosSerial
}

$Stable = @(
  'cn.hz.wireless-canvas'
  'win32'
  $Arch
  $Parts.machineGuid
  $Parts.systemUuid
  $Parts.baseBoardSerial
  $Parts.biosSerial
  $Parts.hostname
) -join "`n"

$Sha = [System.Security.Cryptography.SHA256]::Create()
$Bytes = $Sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Stable))

$Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
$Bits = 0
$Value = [long]0
$Out = New-Object System.Text.StringBuilder
foreach ($b in $Bytes) {
  $Value = [long](($Value -shl 8) -bor $b)
  $Bits += 8
  while ($Bits -ge 5) {
    [void]$Out.Append($Alphabet[[int](($Value -shr ($Bits - 5)) -band 31)])
    $Bits -= 5
  }
}
if ($Bits -gt 0) {
  [void]$Out.Append($Alphabet[[int](($Value -shl (5 - $Bits)) -band 31)])
}

$Body = $Out.ToString().Substring(0, 20) -replace '.{4}', '$0-'
$MachineCode = 'HZC-' + $Body.TrimEnd('-')

Write-Output "machineCode : $MachineCode"
Write-Output "hostname    : $($Parts.hostname)"
Write-Output "machineGuid : $($Parts.machineGuid)"
Write-Output "systemUuid  : $($Parts.systemUuid)"
Write-Output "baseBoard   : $($Parts.baseBoardSerial)"
Write-Output "biosSerial  : $($Parts.biosSerial)"
Write-Output "sha256      : $([System.BitConverter]::ToString($Bytes).Replace('-','').ToLowerInvariant())"

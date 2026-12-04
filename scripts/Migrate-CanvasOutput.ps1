#requires -Version 5.1
<#
.SYNOPSIS
Consolidates Canvas media under the Windows installation's primary output folder.
.DESCRIPTION
Exit the desktop app before migrating. Use -Preview to check which files are selected.
Use -OlderOutputDirectory for an additional historical Canvas output folder.
#>
[CmdletBinding()]
param(
    [string] $ProfileDirectory = (Join-Path $env:APPDATA 'hz-wireless-canvas'),
    [string] $OutputDirectory = 'D:\HZ-WirelessCanvas\output',
    [string] $LegacyDataOutput = 'D:\HZ-WirelessCanvas-Data\output',
    [string] $DefaultExportDirectory = 'D:\zhenzhen',
    [string[]] $OlderOutputDirectory = @(),
    [switch] $Preview
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

function FullPath([string] $Path) {
    if ($Path -notmatch '^[a-zA-Z]:[\\/]') { throw "Expected an absolute local directory: $Path" }
    $full = [IO.Path]::GetFullPath($Path)
    if ($full.Length -le 3) { throw "A drive root cannot be used: $full" }
    return $full.TrimEnd('\')
}

function IsWithin([string] $Parent, [string] $Child) {
    return $Child.StartsWith($Parent + '\', [StringComparison]::OrdinalIgnoreCase)
}

function PhysicalPath([string] $Path) {
    $full = FullPath $Path
    for ($hop = 0; $hop -lt 24; $hop++) {
        $root = [IO.Path]::GetPathRoot($full)
        $parts = $full.Substring($root.Length).Split('\')
        $pathSoFar = $root
        $followed = $false
        for ($i = 0; $i -lt $parts.Length; $i++) {
            $pathSoFar = Join-Path $pathSoFar $parts[$i]
            $item = Get-Item -LiteralPath $pathSoFar -Force -ErrorAction SilentlyContinue
            if (!$item -or !($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { continue }
            $link = @($item.Target)[0]
            if (!$link) { throw "Cannot resolve the directory link: $pathSoFar" }
            if ($link.StartsWith('\??\') -or $link.StartsWith('\\?\')) { $link = $link.Substring(4) }
            if (![IO.Path]::IsPathRooted($link)) { $link = Join-Path ([IO.Path]::GetDirectoryName($pathSoFar)) $link }
            for ($j = $i + 1; $j -lt $parts.Length; $j++) { $link = Join-Path $link $parts[$j] }
            $full = FullPath $link
            $followed = $true
            break
        }
        if (!$followed) { return $full }
    }
    throw "Too many directory links: $Path"
}

function TreeFiles([string] $Root, [switch] $TopOnly, [switch] $SkipArchive) {
    if (!(Test-Path -LiteralPath $Root -PathType Container)) { return }
    foreach ($entry in Get-ChildItem -LiteralPath $Root -Force) {
        if ($SkipArchive -and $entry.Name -in @('__hz_canvas_output_archive', '.canvas-output-migration.lock')) { continue }
        if ($TopOnly -and ($entry.PSIsContainer -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint))) { continue }
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Unexpected link inside an output directory: $($entry.FullName)"
        }
        if (!$entry.PSIsContainer) { $entry }
        elseif (!$TopOnly) { TreeFiles $entry.FullName }
    }
}

function Field($Object, [string] $Name) {
    if ($null -ne $Object -and $Object.PSObject.Properties[$Name]) { return $Object.$Name }
}

function ReadJson([string] $Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        if ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Unexpected settings file link: $Path"
        }
        return Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json
    }
}

function HashFile([string] $Path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $sha.Dispose() }
}

function EnsureOutputParent([string] $Path) {
    if (!(IsWithin $output $Path)) { throw "Invalid destination: $Path" }
    $parent = [IO.Path]::GetDirectoryName($Path)
    if ((PhysicalPath $parent) -ne $parent) { throw "Destination points outside its directory: $parent" }
    [void] [IO.Directory]::CreateDirectory($parent)
}

function StoreFile([string] $Source, [string] $Destination, [string] $Hash) {
    EnsureOutputParent $Destination
    if (Test-Path -LiteralPath $Destination) {
        if ((PhysicalPath $Destination) -ne $Destination -or !(Test-Path -LiteralPath $Destination -PathType Leaf) -or (HashFile $Destination) -ne $Hash) {
            throw "Destination is not the same file: $Destination"
        }
        return
    }
    $temp = $Destination + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        if ($byHash.ContainsKey($Hash)) {
            [void] (New-Item -ItemType HardLink -Path $temp -Target $byHash[$Hash])
        } else {
            [IO.File]::Copy($Source, $temp, $false)
            [IO.File]::SetLastWriteTimeUtc($temp, [IO.File]::GetLastWriteTimeUtc($Source))
        }
        if ((HashFile $temp) -ne $Hash) { throw "Checksum mismatch: $Source" }
        [IO.File]::Move($temp, $Destination)
        if (!$byHash.ContainsKey($Hash)) { $byHash[$Hash] = $Destination }
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function SyncSettings([string] $Path, $Value) {
    if (!$Value) { return }
    $temp = $Path + $suffix + '.tmp'
    $backup = $Path + $suffix
    [IO.File]::WriteAllText($temp, ($Value | ConvertTo-Json -Depth 100), [Text.UTF8Encoding]::new($false))
    try {
        [IO.File]::Replace($temp, $Path, $backup)
        $settingsBackups.Add([pscustomobject]@{ Path = $Path; Backup = $backup })
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function AddSource([string] $Path, [string] $Category, $Location) {
    if (![IO.Directory]::Exists($Path)) { return }
    $real = PhysicalPath $Path
    if ($real -eq $output -or (IsWithin $output $real)) { return }
    if ((IsWithin $real $output) -or (IsWithin $real $profile) -or $real -eq $profile) { throw "Invalid source directory: $real" }
    $existing = $sources | Where-Object Root -EQ $real | Select-Object -First 1
    if ($existing) {
        if ($Location) { $existing.Locations.Add($Location) }
        return
    }
    foreach ($source in $sources) {
        if ((IsWithin $source.Root $real) -or (IsWithin $real $source.Root)) { throw "Overlapping output directories: $real and $($source.Root)" }
    }
    $record = [pscustomobject]@{ Root = $real; Category = $Category; Locations = [Collections.Generic.List[object]]::new() }
    if ($Location) { $record.Locations.Add($Location) }
    $sources.Add($record)
}

$profile = PhysicalPath $ProfileDirectory
$output = FullPath $OutputDirectory
$legacyOutput = Join-Path $profile 'output'
$settingsPath = PhysicalPath (Join-Path $profile 'data\settings.json')
$storagePath = PhysicalPath (Join-Path $profile 'data\output-storage.json')
$archive = Join-Path $output '__hz_canvas_output_archive'
$drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($output))
if (!$drive.IsReady -or $drive.DriveFormat -ne 'NTFS') { throw 'The destination needs an available NTFS drive.' }
if (![IO.Directory]::Exists($profile)) { throw "Canvas profile not found: $profile" }
if ((PhysicalPath $output) -ne $output -or $output -eq $profile -or (IsWithin $output $profile) -or (IsWithin $profile $output)) {
    throw 'The output directory must be a normal local directory outside the Canvas user profile.'
}
if (!$Preview -and (FullPath $ProfileDirectory) -eq (FullPath (Join-Path $env:APPDATA 'hz-wireless-canvas')) -and (Get-Process -Name 'HZ-WirelessCanvas', 'T8-PenguinCanvas' -ErrorAction SilentlyContinue)) {
    throw 'Close HZ-WirelessCanvas completely and run this command again.'
}

$settings = ReadJson $settingsPath
$storage = ReadJson $storagePath
$locations = @(Field $storage 'locations')
$sources = [Collections.Generic.List[object]]::new()
AddSource $legacyOutput 'legacy' $null
AddSource (FullPath $LegacyDataOutput) 'legacy' $null
foreach ($location in $locations) {
    if (!$location -or (Field $location 'id') -notmatch '^~storage-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') { throw 'Invalid saved output location.' }
    AddSource (FullPath $location.directory) 'managed' $location
}
foreach ($old in $OlderOutputDirectory) { AddSource (FullPath $old) 'legacy' $null }

# Only the application's default export folder is imported wholesale at its top level.
# Custom export folders can also contain personal files, so only known generated names are selected below.
$autoExport = Field $settings 'fileSavePath'
$exportFolders = @((FullPath $DefaultExportDirectory))
if ($autoExport -and $autoExport -match '^[a-zA-Z]:[\\/]') { $exportFolders += (FullPath $autoExport) }
$exportFolders = @($exportFolders | ForEach-Object { PhysicalPath $_ } | Select-Object -Unique)
$media = '\.(png|jpe?g|webp|gif|avif|bmp|heic|heif|tiff?|svg|mp4|mov|webm|mkv|m4v|avi|mp3|wav|flac|aac|m4a|ogg|opus|aif|aiff)$'
$byHash = @{}
$byNameAndHash = @{}
$knownNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$work = [Collections.Generic.List[object]]::new()
foreach ($source in $sources) {
    $entries = @(TreeFiles $source.Root)
    foreach ($file in $entries) { [void] $knownNames.Add($file.Name) }
    $work.Add([pscustomobject]@{ Source = $source; Files = $entries })
}
$targetFiles = @(TreeFiles $output -SkipArchive)
foreach ($file in $targetFiles) { [void] $knownNames.Add($file.Name) }
$exports = [Collections.Generic.List[object]]::new()
foreach ($folder in $exportFolders) {
    if ($folder -eq $output -or (IsWithin $output $folder) -or ($sources | Where-Object Root -EQ $folder)) { continue }
    if ($folder -eq $profile -or (IsWithin $folder $profile) -or (IsWithin $folder $output)) { throw "Invalid automatic export directory: $folder" }
    $defaultExport = (PhysicalPath $DefaultExportDirectory) -eq $folder
    foreach ($file in @(TreeFiles $folder -TopOnly)) {
        if ($file.Name -match $media -and ($defaultExport -or $knownNames.Contains($file.Name))) { $exports.Add($file) }
    }
}
$sourceCount = $exports.Count
foreach ($item in $work) { $sourceCount += $item.Files.Count }
Write-Host "Found $sourceCount output files to merge into $output"
if ($Preview) { return }

[void] [IO.Directory]::CreateDirectory($output)
$suffix = '.before-canvas-output-' + [guid]::NewGuid().ToString('N')
$lockPath = Join-Path $output '.canvas-output-migration.lock'
$lock = [IO.File]::Open($lockPath, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
$settingsBackups = [Collections.Generic.List[object]]::new()
$renamed = [Collections.Generic.List[object]]::new()
$exportDeletes = [Collections.Generic.List[object]]::new()
$conflicts = 0
$createdLegacyLink = $false
$completed = $false

try {
try {
    foreach ($file in $targetFiles) {
        $hash = HashFile $file.FullName
        if (!$byHash.ContainsKey($hash)) { $byHash[$hash] = $file.FullName }
        $byNameAndHash[$file.Name + ':' + $hash] = $file.FullName
    }
    $work.Add([pscustomobject]@{ Source = $null; Files = $exports.ToArray() })
    foreach ($item in $work) {
        $source = $item.Source
        $records = [Collections.Generic.List[object]]::new()
        $overlay = $false
        $scopedMount = if ($source -and $source.Locations.Count) { Join-Path $archive ($source.Locations[0].id.Substring(1)) } else { $null }
        if ($scopedMount) { EnsureOutputParent (Join-Path $scopedMount 'placeholder') }
        foreach ($file in $item.Files) {
            $hash = HashFile $file.FullName
            $relative = if ($source) { $file.FullName.Substring($source.Root.Length + 1) } else { $file.Name }
            $identity = $file.Name + ':' + $hash
            $dest = if ($scopedMount) { Join-Path $scopedMount $relative }
            elseif (!$source -and $byNameAndHash.ContainsKey($identity)) { $byNameAndHash[$identity] }
            else { Join-Path $output $relative }
            EnsureOutputParent $dest
            if ((Test-Path -LiteralPath $dest) -and (!(Test-Path -LiteralPath $dest -PathType Leaf) -or (HashFile $dest) -ne $hash)) {
                if ($scopedMount) { throw "Saved output location already contains different content: $dest" }
                $overlay = $true
                $conflicts++
                $name = '{0}-{1}{2}' -f [IO.Path]::GetFileNameWithoutExtension($relative), $hash.Substring(0,16), [IO.Path]::GetExtension($relative)
                $dest = Join-Path (Join-Path $output 'Recovered outputs') $name
            }
            StoreFile $file.FullName $dest $hash
            if (!$byNameAndHash.ContainsKey($identity)) { $byNameAndHash[$identity] = $dest }
            $records.Add([pscustomobject]@{ File = $file; Relative = $relative; Destination = $dest; Hash = $hash })
        }
        if (!$source) { foreach ($entry in $records) { $exportDeletes.Add($entry) }; continue }

        $mount = $output
        if ($scopedMount) { $mount = $scopedMount }
        elseif ($overlay) {
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $mountId = 'legacy-' + [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($source.Root.ToLowerInvariant()))).Replace('-', '').Substring(0, 16) }
            finally { $sha.Dispose() }
            $mount = Join-Path $archive $mountId
            EnsureOutputParent (Join-Path $mount 'placeholder')
            foreach ($entry in $records) { StoreFile $entry.Destination (Join-Path $mount $entry.Relative) $entry.Hash }
        }
        foreach ($location in $source.Locations) { $location.directory = $mount }
        $renamed.Add([pscustomobject]@{ Root = $source.Root; Mount = $mount; Backup = $source.Root + $suffix; Records = $records; Switched = $false })
    }

    foreach ($item in $renamed) {
        $link = $item.Backup + '.link'
        [void] (New-Item -ItemType Junction -Path $link -Target $item.Mount)
        try {
            [IO.Directory]::Move($item.Root, $item.Backup)
            try { [IO.Directory]::Move($link, $item.Root) }
            catch { [IO.Directory]::Move($item.Backup, $item.Root); throw }
            $item.Switched = $true
            if ((PhysicalPath $item.Root) -ne $item.Mount) { throw "Could not verify output link: $($item.Root)" }
        } finally { if ([IO.Directory]::Exists($link)) { [IO.Directory]::Delete($link) } }
    }
    if (![IO.Directory]::Exists($legacyOutput)) {
        [void] (New-Item -ItemType Junction -Path $legacyOutput -Target $output)
        $createdLegacyLink = $true
    }
    if ($storage -and $storage.PSObject.Properties['activeId']) {
        $storage.activeId = $null
        SyncSettings $storagePath $storage
    }
    if ($settings -and $settings.PSObject.Properties['fileSavePath'] -and $settings.fileSavePath -ne $output) {
        $settings.fileSavePath = $output
        SyncSettings $settingsPath $settings
    }
} catch {
    foreach ($backup in $settingsBackups) { [IO.File]::Replace($backup.Backup, $backup.Path, $null) }
    if ($createdLegacyLink -and (PhysicalPath $legacyOutput) -eq $output) { [IO.Directory]::Delete($legacyOutput) }
    foreach ($item in $renamed | Where-Object Switched) {
        if ((PhysicalPath $item.Root) -eq $item.Mount) {
            [IO.Directory]::Delete($item.Root)
            [IO.Directory]::Move($item.Backup, $item.Root)
        }
    }
    throw
}

# Preserve unexpected or modified files. A verified junction never participates in recursive deletion.
foreach ($item in $renamed) {
    if ((PhysicalPath $item.Backup) -ne $item.Backup -or [IO.Path]::GetDirectoryName($item.Backup) -ne [IO.Path]::GetDirectoryName($item.Root)) {
        throw "Unexpected source backup path: $($item.Backup)"
    }
    if (@(TreeFiles $item.Backup).Count -ne $item.Records.Count) { throw "Source files changed during migration. Kept: $($item.Backup)" }
    foreach ($entry in $item.Records) {
        if ((HashFile (Join-Path $item.Backup $entry.Relative)) -ne $entry.Hash -or (HashFile (Join-Path $item.Root $entry.Relative)) -ne $entry.Hash) {
            throw "Source or migrated file changed. Kept: $($item.Backup)"
        }
    }
    Remove-Item -LiteralPath $item.Backup -Recurse -Force
}
foreach ($entry in $exportDeletes) {
    if ((PhysicalPath $entry.File.FullName) -ne $entry.File.FullName -or (HashFile $entry.File.FullName) -ne $entry.Hash -or (HashFile $entry.Destination) -ne $entry.Hash) {
        throw "Automatic export changed. Kept: $($entry.File.FullName)"
    }
    Remove-Item -LiteralPath $entry.File.FullName -Force
}
foreach ($backup in $settingsBackups) { [IO.File]::Delete($backup.Backup) }
$completed = $true
} finally {
    $lock.Dispose()
    if ($completed) { [IO.File]::Delete($lockPath) }
}
Write-Host "Finished. Files checked: $sourceCount. Different files sharing a name preserved: $conflicts. Output: $output"

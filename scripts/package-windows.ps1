#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Package Bloodhush for Windows x86_64:
#   - out\bloodhush-windows-x86_64.zip containing:
#       bloodhush-windows-x86_64\bloodhush.exe         (when experimental 0.x exe build succeeded)
#       bloodhush-windows-x86_64\ui\**            (zero-build Studio + HUD UI assets)
#       bloodhush-windows-x86_64\liblede_core.dll (C ABI fallback shared library)
#       bloodhush-windows-x86_64\lede_core.h      (C ABI header, when present)
#       bloodhush-windows-x86_64\README.txt       (quick-start & fallback instructions)
#   - out\SHA256SUMS.txt

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$OutDir = Join-Path $RootDir "out"
$UiSrc = Join-Path $RootDir "ui"
$PkgName = "bloodhush-windows-x86_64"
$ZipName = "$PkgName.zip"
$ZipPath = Join-Path $OutDir $ZipName
$SumsPath = Join-Path $OutDir "SHA256SUMS.txt"

$MainBlood = Join-Path $RootDir "packages\lede_app\src\main.blood"
$Version = "1.0.0"
if (Test-Path $MainBlood) {
    $match = Select-String -Path $MainBlood -Pattern '^pub const LEDE_VERSION: str = "([^"]+)"' | Select-Object -First 1
    if ($match) {
        $Version = $match.Matches[0].Groups[1].Value
    }
}

if (-not (Test-Path (Join-Path $UiSrc "index.html"))) {
    Write-Error "[package-windows] ERROR: UI assets missing under $UiSrc"
    exit 1
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$ExePath = Join-Path $OutDir "bloodhush.exe"
$DllCandidates = @(
    (Join-Path $OutDir "liblede_core.dll"),
    (Join-Path $OutDir "lede_core.dll")
)
$DllPath = $DllCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$HeaderPath = Join-Path $OutDir "lede_core.h"

$HasExe = Test-Path $ExePath
$HasDll = $null -ne $DllPath

if (-not $HasExe -and -not $HasDll) {
    Write-Error "[package-windows] ERROR: neither out\bloodhush.exe nor out\liblede_core.dll exists. Build first."
    exit 1
}

$StageRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("bloodhush-win-" + [System.Guid]::NewGuid().ToString("N"))
$PkgDir = Join-Path $StageRoot $PkgName

try {
    New-Item -ItemType Directory -Force -Path (Join-Path $PkgDir "ui") | Out-Null

    Write-Host "[package-windows] Staging $PkgName (v$Version)..."

    if ($HasExe) {
        Copy-Item -Force $ExePath (Join-Path $PkgDir "bloodhush.exe")
        Write-Host "[package-windows] Included bloodhush.exe"
    } else {
        Write-Warning "[package-windows] out\bloodhush.exe not present (Blood 0.x Windows exe fallback mode); packaging liblede_core.dll + UI."
    }

    if ($HasDll) {
        Copy-Item -Force $DllPath (Join-Path $PkgDir "liblede_core.dll")
        Write-Host "[package-windows] Included fallback liblede_core.dll"
    }

    if (Test-Path $HeaderPath) {
        Copy-Item -Force $HeaderPath (Join-Path $PkgDir "lede_core.h")
    }

    Copy-Item -Recurse -Force (Join-Path $UiSrc "*") (Join-Path $PkgDir "ui")
    Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $PkgDir "ui\CHANGELOG.md")
    foreach ($Text in "LICENSE", "NOTICE", "packaging\THIRD-PARTY-LICENSES.txt") {
        Copy-Item -Force (Join-Path $RootDir $Text) $PkgDir
    }

    $ExeNote = if ($HasExe) {
        "Run bloodhush.exe directly from this extracted folder (.\ui is auto-discovered, zero flags needed)."
    } else {
        "NOTE: bloodhush.exe was omitted in this experimental Blood 0.x Windows build. Use liblede_core.dll + lede_core.h as the native C ABI fallback library."
    }

    $Readme = @"
Bloodhush $Version - Windows (x86_64)
Say it out loud. It stays here. 100% offline speech-to-text powered by TinyASR v10.

Quick Start
-----------
$ExeNote

CLI Commands (when bloodhush.exe is included)
----------------------------------------
  .\bloodhush.exe --self-test
  .\bloodhush.exe --download-model all-core
  .\bloodhush.exe --transcribe recording.wav --lang auto --format md
  .\bloodhush.exe --ui-server --port 0
  .\bloodhush.exe --help

Fallback Shared Library
-----------------------
  liblede_core.dll (+ lede_core.h) exposes Bloodhush's Blood core over the C ABI
  for native Windows host integration.
"@
    Set-Content -Path (Join-Path $PkgDir "README.txt") -Value $Readme -Encoding UTF8

    if (Test-Path $ZipPath) {
        Remove-Item -Force $ZipPath
    }

    Write-Host "[package-windows] Creating $ZipPath..."
    Compress-Archive -Path $PkgDir -DestinationPath $ZipPath -CompressionLevel Optimal -Force

    $Hash = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    Set-Content -Path $SumsPath -Value "$Hash  $ZipName" -Encoding ASCII

    Write-Host "[package-windows] Done:"
    Get-Item $ZipPath, $SumsPath | Format-Table Name, Length -AutoSize
    Get-Content $SumsPath
} finally {
    if (Test-Path $StageRoot) {
        Remove-Item -Recurse -Force $StageRoot
    }
}

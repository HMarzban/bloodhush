#Requires -Version 5.1
<#
Packages out\bloodhush.exe for Windows x86_64:
  out\bloodhush-windows-x86_64-setup.exe   installer for one person, no administrator rights (Inno Setup 6)
  out\bloodhush-windows-x86_64.zip         the same files to unpack by hand
  out\SHA256SUMS.txt
Nothing is signed.
#>
param([switch]$ZipOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$OutDir = Join-Path $RootDir "out"
$WinDir = Join-Path $RootDir "packaging\windows"
$Name = "bloodhush-windows-x86_64"
$BuiltExe = Join-Path $OutDir "bloodhush.exe"

function Stop-With([string]$Text) { Write-Host "[package-windows] ERROR: $Text"; exit 1 }

if (-not (Test-Path $BuiltExe)) { Stop-With "out\bloodhush.exe is missing. Build first: blood build lede_app.main -o out\bloodhush.exe" }
if (-not (Test-Path (Join-Path $RootDir "ui\index.html"))) { Stop-With "the pages are missing in ui" }
$Found = Select-String -Path (Join-Path $RootDir "packages\core_protocol\src\protocol.blood") -Pattern '^pub const APP_VERSION: str = "([^"]+)"'
if (-not $Found) { Stop-With "no APP_VERSION in protocol.blood" }
$Version = $Found.Matches[0].Groups[1].Value

# A program with windows, not one for a terminal: without this a black box opens beside the app. It is the same change that
# `editbin /SUBSYSTEM:WINDOWS` makes. The linker cannot be told, because then it wants a WinMain.
function Set-WindowsSubsystem([string]$Path) {
    $Bytes = [System.IO.File]::ReadAllBytes($Path)
    $Pe = [BitConverter]::ToInt32($Bytes, 0x3C)
    if ($Bytes[$Pe] -ne 0x50 -or $Bytes[$Pe + 1] -ne 0x45) { Stop-With "$Path is not a program" }
    $At = $Pe + 24 + 68
    if ($Bytes[$At] -ne 2 -and $Bytes[$At] -ne 3) { Stop-With "unexpected subsystem $($Bytes[$At]) in $Path" }
    $Bytes[$At] = 2
    [System.IO.File]::WriteAllBytes($Path, $Bytes)
}

$Stage = Join-Path ([System.IO.Path]::GetTempPath()) ("bloodhush-" + [Guid]::NewGuid().ToString("N"))
$Dir = Join-Path $Stage $Name
try {
    New-Item -ItemType Directory -Force $Dir | Out-Null
    Write-Host "[package-windows] Bloodhush $Version"
    Copy-Item $BuiltExe $Dir
    Set-WindowsSubsystem (Join-Path $Dir "bloodhush.exe")

    & rustc --edition 2024 --target x86_64-pc-windows-msvc -C opt-level=s -C panic=abort -C target-feature=+crt-static `
        -C strip=symbols -o (Join-Path $Dir "bloodhush.com") (Join-Path $WinDir "console.rs")
    if ($LASTEXITCODE -ne 0) { Stop-With "rustc could not build bloodhush.com" }
    Remove-Item -ErrorAction SilentlyContinue (Join-Path $Dir "bloodhush.pdb")

    # The C runtime of Visual Studio, which a fresh Windows does not have. Microsoft allows to ship it beside the program.
    $Vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
    foreach ($File in "vcruntime140.dll", "vcruntime140_1.dll") {
        $Dll = Get-Item "$Vs\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT\$File" | Sort-Object { $_.VersionInfo.FileVersionRaw } | Select-Object -Last 1
        if (-not $Dll) { Stop-With "$File is missing in the Visual Studio under '$Vs'" }
        Copy-Item $Dll.FullName $Dir
    }

    Copy-Item -Recurse (Join-Path $RootDir "ui") $Dir
    Remove-Item -ErrorAction SilentlyContinue (Join-Path $Dir "ui\CHANGELOG.md")
    foreach ($Text in "LICENSE", "NOTICE", "packaging\THIRD-PARTY-LICENSES.txt") {
        Copy-Item (Join-Path $RootDir $Text) $Dir
    }

    $Results = @("$Name.zip")
    $Zip = Join-Path $OutDir "$Name.zip"
    Remove-Item -ErrorAction SilentlyContinue $Zip
    # Read from the folder itself: a virus scanner can hold a new file for a moment, then it is tried again
    for ($Try = 1; ; $Try++) {
        try { Compress-Archive -Path $Dir -DestinationPath $Zip -CompressionLevel Optimal -Force; break }
        catch { if ($Try -ge 5) { throw }; Start-Sleep -Seconds 1 }
    }

    if (-not $ZipOnly) {
        $Places = @("${env:ProgramFiles(x86)}\Inno Setup 6", "$env:ProgramFiles\Inno Setup 6", "$env:LOCALAPPDATA\Programs\Inno Setup 6")
        $Iscc = Get-Command iscc -ErrorAction SilentlyContinue | ForEach-Object { $_.Source }
        if (-not $Iscc) { $Iscc = $Places | ForEach-Object { Join-Path $_ "ISCC.exe" } | Where-Object { Test-Path $_ } | Select-Object -First 1 }
        if (-not $Iscc) { Stop-With "Inno Setup 6 is missing (https://jrsoftware.org/isdl.php). Use -ZipOnly for the zip alone." }
        & $Iscc /Qp "/DVersion=$Version" "/DSource=$Dir" "/DOut=$OutDir" (Join-Path $WinDir "bloodhush.iss")
        if ($LASTEXITCODE -ne 0) { Stop-With "Inno Setup ended with $LASTEXITCODE" }
        $Results += "$Name-setup.exe"
    }

    $Sums = foreach ($File in $Results) {
        "{0}  {1}" -f (Get-FileHash (Join-Path $OutDir $File) -Algorithm SHA256).Hash.ToLowerInvariant(), $File
    }
    [System.IO.File]::WriteAllText((Join-Path $OutDir "SHA256SUMS.txt"), (($Sums -join "`n") + "`n"))
    $Sums
} finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Stage
}

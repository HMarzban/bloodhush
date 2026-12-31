#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Build ONE unified Rust staticlib (native/host -> lede_host.lib) and COPY (never symlink!)
# the archive and frozen C99 header into packages/host_ffi/native/{lib,include}.

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$HostDir = Join-Path $RootDir "native\host"
$DestLibDir = Join-Path $RootDir "packages\host_ffi\native\lib"
$DestIncDir = Join-Path $RootDir "packages\host_ffi\native\include"

Write-Host "[stage-native] Building native/host (release staticlib)..."
$env:GIT_LFS_SKIP_SMUDGE = "1"
cargo build --manifest-path (Join-Path $HostDir "Cargo.toml") --release
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$ArchiveMsvc = Join-Path $HostDir "target\release\lede_host.lib"
$ArchiveGnu  = Join-Path $HostDir "target\release\liblede_host.a"
$HeaderSrc   = Join-Path $HostDir "include\lede_host.h"

New-Item -ItemType Directory -Force -Path $DestLibDir | Out-Null
New-Item -ItemType Directory -Force -Path $DestIncDir | Out-Null

if (Test-Path $ArchiveMsvc) {
    Copy-Item -Force $ArchiveMsvc (Join-Path $DestLibDir "lede_host.lib")
    Write-Host "[stage-native] Staged lede_host.lib -> $DestLibDir\lede_host.lib"
} elseif (Test-Path $ArchiveGnu) {
    Copy-Item -Force $ArchiveGnu (Join-Path $DestLibDir "liblede_host.a")
    Write-Host "[stage-native] Staged liblede_host.a -> $DestLibDir\liblede_host.a"
} else {
    Write-Error "[stage-native] ERROR: expected lede_host.lib or liblede_host.a in $HostDir\target\release"
    exit 1
}

Copy-Item -Force $HeaderSrc (Join-Path $DestIncDir "lede_host.h")
Write-Host "[stage-native] Staged lede_host.h -> $DestIncDir\lede_host.h"

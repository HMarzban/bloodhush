# Installs the Blood compiler of BLOOD_VERSION for a build on GitHub, in %LOCALAPPDATA%\Programs\Blood.
# As scripts/install-blood.sh: the archive must have the checksum in scripts/blood.sha256.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Version = $env:BLOOD_VERSION
if (-not $Version) { throw "set BLOOD_VERSION, for example 0.0.28" }
$Name = "blood-$Version-windows-x86_64.zip"
$Want = Get-Content (Join-Path $PSScriptRoot "blood.sha256") | ForEach-Object { $p = $_ -split "\s+"; if ($p[1] -eq $Name) { $p[0] } }
if (-not $Want) { throw "no checksum for $Name in scripts/blood.sha256" }
$Zip = Join-Path ([IO.Path]::GetTempPath()) $Name
Invoke-WebRequest -UseBasicParsing -MaximumRetryCount 3 -RetryIntervalSec 5 -Uri "https://github.com/anomalyco/blood/releases/download/v$Version/$Name" -OutFile $Zip
$Got = (Get-FileHash $Zip -Algorithm SHA256).Hash.ToLower()
if ($Got -ne $Want) { throw "$Name has the checksum $Got, expected $Want" }
$Root = Join-Path $env:LOCALAPPDATA "Programs\Blood"
if (Test-Path $Root) { throw "$Root is already there" }
New-Item -ItemType Directory -Force -Path $Root | Out-Null
& "$env:SystemRoot\System32\tar.exe" -xf $Zip -C $Root
if ($LASTEXITCODE -ne 0) { throw "could not unpack $Name" }
Remove-Item $Zip
$Bin = Join-Path $Root "bin"
if ($env:GITHUB_PATH) { Add-Content -Path $env:GITHUB_PATH -Value $Bin }
& (Join-Path $Bin "blood.exe") --version
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

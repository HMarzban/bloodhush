#Requires -Version 5.1
<#
Starts the packaged app the way a person does and looks at what Windows sees: words on a terminal, one window,
a second start, a closed window that stays in the tray, Quit, nothing left behind.

  powershell -File tests\windows\smoke.ps1 [-Dir <folder with bloodhush.exe>]   (default: unpacks out\bloodhush-windows-x86_64.zip)

Needs a signed-in desktop. Uses data folders of its own. Ends with 0 when everything holds.
#>
param([string]$Dir = "")
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$Temp = Join-Path ([IO.Path]::GetTempPath()) ("bloodhush-smoke-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $Temp | Out-Null
if (-not $Dir) {
    $Zip = Join-Path $PSScriptRoot "..\..\out\bloodhush-windows-x86_64.zip"
    Expand-Archive $Zip $Temp
    $Dir = Join-Path $Temp "bloodhush-windows-x86_64"
}
if (Get-Process bloodhush -ErrorAction SilentlyContinue) { throw "Bloodhush is running. Quit it first." }

Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class Win {
  public delegate bool Each(IntPtr w, IntPtr l);
  [DllImport("user32")] static extern bool EnumWindows(Each e, IntPtr l);
  [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32")] public static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
  [DllImport("user32")] public static extern int GetWindowLong(IntPtr w, int i);
  public static IntPtr Find(uint pid, string cls) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((w, l) => { uint p; GetWindowThreadProcessId(w, out p); var s = new StringBuilder(99); GetClassName(w, s, 99);
      if (p == pid && s.ToString() == cls) { found = w; return false; } return true; }, IntPtr.Zero);
    return found; } }
'@

$Bad = 0
function Check([string]$What, [bool]$Ok) {
    Write-Host ("{0}  {1}" -f $(if ($Ok) { "ok  " } else { "FAIL" }), $What)
    if (-not $Ok) { $script:Bad++ }
}
function Wait-For([scriptblock]$Test, [int]$Ms = 20000) {
    $End = [Environment]::TickCount + $Ms
    while ([Environment]::TickCount -lt $End) { if (& $Test) { return $true }; Start-Sleep -Milliseconds 20 }
    return $false
}

# Folders of its own, so that the texts and settings of this computer are not touched
$env:APPDATA = Join-Path $Temp "roaming"; $env:LOCALAPPDATA = Join-Path $Temp "local"
New-Item -ItemType Directory -Force $env:APPDATA, $env:LOCALAPPDATA | Out-Null
$Exe = Join-Path $Dir "bloodhush.exe"; $Com = Join-Path $Dir "bloodhush.com"
try {
    $Said = (& $Com --version | Out-String).Trim(); Check "--version prints through a pipe: $Said" ($LASTEXITCODE -eq 0 -and $Said -match '\d+\.\d+\.\d+')
    & $Com --self-test | Out-Null; Check "--self-test ends with 0" ($LASTEXITCODE -eq 0)
    & $Com --no-such-word 2>&1 | Out-Null; Check "an unknown word ends with an error" ($LASTEXITCODE -ne 0)

    $Watch = [Diagnostics.Stopwatch]::StartNew()
    $App = Start-Process $Exe -PassThru -WorkingDirectory $Temp
    $Id = [uint32]$App.Id
    $Shown = Wait-For { $w = [Win]::Find($Id, "Bloodhush"); $w -ne [IntPtr]::Zero -and [Win]::IsWindowVisible($w) }
    Check "a window after $($Watch.ElapsedMilliseconds) ms" $Shown
    $Window = [Win]::Find($Id, "Bloodhush")
    Check "no console window" ([Win]::Find($Id, "ConsoleWindowClass") -eq [IntPtr]::Zero)
    Check "the page runs" (Wait-For { Test-Path (Join-Path $env:APPDATA "app.bloodhush.desktop\*") })
    Check "WebView2 keeps its data in the local folder" (Wait-For { Test-Path (Join-Path $env:LOCALAPPDATA "app.bloodhush.desktop\webview") })
    Start-Sleep -Seconds 2

    $Hud = [Win]::Find($Id, "BloodhushDisplay")
    if ($Hud -ne [IntPtr]::Zero) {
        $Style = [Win]::GetWindowLong($Hud, -20)
        Check "the display never takes the focus and stays on top" (($Style -band 0x08000008) -eq 0x08000008)
    }

    [Win]::PostMessage($Window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    Check "closing hides the window" (Wait-For { -not [Win]::IsWindowVisible($Window) })
    Start-Sleep -Milliseconds 500
    Check "and the app goes on" (-not $App.HasExited)

    $Second = Start-Process $Exe -PassThru -WorkingDirectory $Temp
    Check "a second start ends by itself" ($Second.WaitForExit(15000))
    Check "and brings the window back" (Wait-For { [Win]::IsWindowVisible($Window) })
    Check "one copy runs" (@(Get-Process bloodhush).Count -eq 1)

    & $Com --quit | Out-Null
    Check "--quit ends the app" ($App.WaitForExit(15000))
    Check "nothing is left behind" (Wait-For { -not (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$Temp*" }) })
} finally {
    Get-Process bloodhush -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force
    Start-Sleep -Milliseconds 500
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Temp
}
if ($Bad) { Write-Host "$Bad failed"; exit 1 }
Write-Host "All good."

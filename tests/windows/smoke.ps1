#Requires -Version 5.1
<#
Starts the packaged app the way a person does and looks at what Windows sees: words on a terminal, one window,
a second start, a closed window that stays in the tray, Quit, nothing left behind.

  powershell -File tests\windows\smoke.ps1              unpacks out\bloodhush-windows-x86_64.zip and tries it
  powershell -File tests\windows\smoke.ps1 -Installer   installs out\bloodhush-windows-x86_64-setup.exe, tries it, removes it
  powershell -File tests\windows\smoke.ps1 -Dir <folder with bloodhush.exe>

Needs a signed-in desktop. Uses data folders of its own. Saves pictures in out\shots. Ends with 0 when everything holds.
#>
param([string]$Dir = "", [switch]$Installer)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
$Temp = Join-Path ([IO.Path]::GetTempPath()) ("bloodhush-smoke-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $Temp | Out-Null
if (Get-Process bloodhush -ErrorAction SilentlyContinue) { throw "Bloodhush is running. Quit it first." }
$Installed = Join-Path $env:LOCALAPPDATA "Programs\Bloodhush"
$StartMenu = Join-Path ([Environment]::GetFolderPath("Programs")) "Bloodhush.lnk"
if ($Installer) {
    if (Test-Path $Installed) { throw "Bloodhush is already installed in $Installed. Remove it first." }
    $Setup = Start-Process (Join-Path $PSScriptRoot "..\..\out\bloodhush-windows-x86_64-setup.exe") -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -PassThru -Wait
    if ($Setup.ExitCode -ne 0) { throw "the installer ended with $($Setup.ExitCode)" }
    $Dir = $Installed
} elseif (-not $Dir) {
    $Zip = Join-Path $PSScriptRoot "..\..\out\bloodhush-windows-x86_64.zip"
    Expand-Archive $Zip $Temp
    $Dir = Join-Path $Temp "bloodhush-windows-x86_64"
}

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

# Runs a program and gives back its words and its exit code. Windows PowerShell 5.1 takes words on stderr for an error of
# its own, so they go through files.
function Run([string]$Program, [string[]]$Words) {
    $Out = Join-Path $Temp "out.txt"; $Err = Join-Path $Temp "err.txt"
    $P = Start-Process $Program -ArgumentList $Words -PassThru -NoNewWindow -RedirectStandardOutput $Out -RedirectStandardError $Err
    $null = $P.Handle
    if (-not $P.WaitForExit(30000)) { $P.Kill(); return @{ Code = -1; Text = "no end after 30 s" } }
    return @{ Code = $P.ExitCode; Text = ((@(Get-Content $Out) + @(Get-Content $Err)) -join "`n").Trim() }
}
$Shots = Join-Path $PSScriptRoot "..\..\out\shots"
New-Item -ItemType Directory -Force $Shots | Out-Null
function Save-Picture([string]$Name) {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $All = [Windows.Forms.SystemInformation]::VirtualScreen
    $Picture = New-Object Drawing.Bitmap $All.Width, $All.Height
    $Pen = [Drawing.Graphics]::FromImage($Picture)
    try { $Pen.CopyFromScreen($All.Location, [Drawing.Point]::Empty, $All.Size); $Picture.Save((Join-Path $Shots "$Name.png")) }
    catch { Write-Host "no picture ${Name}: $_" } finally { $Pen.Dispose(); $Picture.Dispose() }
}

# Folders of its own, so that the texts and settings of this computer are not touched
$env:APPDATA = Join-Path $Temp "roaming"; $env:LOCALAPPDATA = Join-Path $Temp "local"
New-Item -ItemType Directory -Force $env:APPDATA, $env:LOCALAPPDATA | Out-Null
$Exe = Join-Path $Dir "bloodhush.exe"; $Com = Join-Path $Dir "bloodhush.com"
try {
    $Names = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($Exe))
    $Extra = [regex]::Matches($Names, '(?i)\b(vcruntime|msvcp|concrt|vcomp|mfc|ucrtbased)[\w]*\.dll') | ForEach-Object Value | Sort-Object -Unique
    $Lacking = @($Extra | Where-Object { -not (Test-Path (Join-Path $Dir $_)) })
    Check "brings what a fresh Windows lacks: $Extra $(if ($Lacking) { '- missing beside the app: ' + $Lacking })" (-not $Lacking)

    $R = Run $Com "--version"; Check "--version answers: $($R.Text)" ($R.Code -eq 0 -and $R.Text -match '\d+\.\d+\.\d+')
    $R = Run $Com "--self-test"; Check "--self-test ends with 0" ($R.Code -eq 0)
    $R = Run $Com "--no-such-word"; Check "an unknown word ends with an error and says why" ($R.Code -gt 0 -and $R.Text)

    $Watch = [Diagnostics.Stopwatch]::StartNew()
    $App = Start-Process $Exe -PassThru -WorkingDirectory $Temp
    $Id = [uint32]$App.Id
    $Shown = Wait-For { $w = [Win]::Find($Id, "Bloodhush"); $w -ne [IntPtr]::Zero -and [Win]::IsWindowVisible($w) }
    Check "a window after $($Watch.ElapsedMilliseconds) ms" $Shown
    $Window = [Win]::Find($Id, "Bloodhush")
    Check "no console window" ([Win]::Find($Id, "ConsoleWindowClass") -eq [IntPtr]::Zero)
    Check "the page runs" (Wait-For { Test-Path (Join-Path $env:LOCALAPPDATA "app.bloodhush.desktop\*.json") })
    Check "WebView2 keeps its data in the local folder" (Wait-For { Test-Path (Join-Path $env:LOCALAPPDATA "app.bloodhush.desktop\webview") })
    # The page is there when the title bar has its colour: it is remembered in this file when the window closes
    Start-Sleep -Seconds 3
    Save-Picture "window"

    # Without a language the display says what is missing; with a microphone and a language it listens
    Run $Com "--toggle" | Out-Null
    $Seen = Wait-For { $w = [Win]::Find($Id, "BloodhushDisplay"); $w -ne [IntPtr]::Zero -and [Win]::IsWindowVisible($w) } 5000
    Start-Sleep -Milliseconds 700
    Save-Picture "display"
    Write-Host "      the display was $(if ($Seen) { 'shown' } else { 'not shown' }) after --toggle"
    Run $Com "--toggle" | Out-Null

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

    Run $Com "--quit" | Out-Null
    Check "--quit ends the app" ($App.WaitForExit(15000))
    Check "no process is left behind" (Wait-For { -not (Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -like "*$Temp*" }) })

    if ($Installer) {
        $Entry = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{7C1B6E0B-6B0D-4F5E-9E43-5B1F5D0A7B11}_is1"
        Check "it is in the start menu and in the list of installed apps" ((Test-Path $StartMenu) -and (Test-Path $Entry))
        Start-Process (Join-Path $Dir "unins000.exe") -ArgumentList "/VERYSILENT", "/SUPPRESSMSGBOXES" -Wait
        Check "it removes itself" (Wait-For { -not (Test-Path $Dir) -and -not (Test-Path $StartMenu) -and -not (Test-Path $Entry) })
    }
} finally {
    Get-Process bloodhush -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force
    Start-Sleep -Milliseconds 500
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $Temp
}
if ($Bad) { Write-Host "$Bad failed"; exit 1 }
Write-Host "All good."

; The installer of Bloodhush for Windows, made with Inno Setup 6 by scripts\package-windows.ps1:
;   iscc /DVersion=1.2.3 /DSource=<unpacked folder> /DOut=<folder> bloodhush.iss
; For one person, without administrator rights.

#define App "Bloodhush"

[Setup]
AppId={{7C1B6E0B-6B0D-4F5E-9E43-5B1F5D0A7B11}
AppName={#App}
AppVersion={#Version}
AppVerName={#App} {#Version}
AppPublisher={#App}
AppPublisherURL=https://github.com/HMarzban/bloodhush
AppSupportURL=https://github.com/HMarzban/bloodhush/issues
VersionInfoVersion={#Version}
DefaultDirName={localappdata}\Programs\{#App}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
SetupIconFile=bloodhush.ico
UninstallDisplayIcon={app}\bloodhush.exe
UninstallDisplayName={#App}
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
OutputDir={#Out}
OutputBaseFilename=bloodhush-windows-x86_64-setup
; The running app is asked to quit below. It saves the text it is working on.
CloseApplications=no

[Files]
Source: "{#Source}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[InstallDelete]
; Pages of an older version, and only then: the folder can be chosen on the command line
Type: filesandordirs; Name: "{app}\ui"; Check: WasHere

[Icons]
Name: "{userprograms}\{#App}"; Filename: "{app}\bloodhush.exe"; WorkingDir: "{app}"; AppUserModelID: "app.bloodhush.desktop"

[Run]
Filename: "{app}\bloodhush.exe"; Description: "Open {#App}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\bloodhush.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "quit"

[Code]
const
  Startup = 'Software\Microsoft\Windows\CurrentVersion\Run';
  StartupSwitch = 'Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run';

function WasHere: Boolean;
begin
  Result := FileExists(ExpandConstant('{app}\bloodhush.exe'));
end;

// "Start with Windows" is switched on in the app. It must not stay behind, unless it belongs to another copy.
procedure RemoveFromStartup;
var Entry: String;
begin
  if RegQueryStringValue(HKCU, Startup, 'Bloodhush', Entry) and
     (CompareText(Entry, '"' + ExpandConstant('{app}\bloodhush.exe') + '"') = 0) then
  begin
    RegDeleteValue(HKCU, Startup, 'Bloodhush');
    RegDeleteValue(HKCU, StartupSwitch, 'Bloodhush');
  end;
end;

function IsFree(const Path: String): Boolean;
var F: TFileStream;
begin
  Result := not FileExists(Path);
  if not Result then
  try
    F := TFileStream.Create(Path, fmOpenReadWrite or fmShareExclusive);
    F.Free;
    Result := True;
  except
  end;
end;

// Asks a running app to quit and waits until its file can be replaced.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code, I: Integer; Exe: String;
begin
  Result := '';
  Exe := ExpandConstant('{app}\bloodhush.exe');
  if IsFree(Exe) then Exit;
  Exec(Exe, '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  for I := 1 to 100 do
  begin
    if IsFree(Exe) then Exit;
    Sleep(100);
  end;
  Result := 'Bloodhush is still running. Right-click its icon beside the clock, choose Quit, then try again.';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var I: Integer; Data: String;
begin
  if Step = usUninstall then
    for I := 1 to 100 do
    begin
      if IsFree(ExpandConstant('{app}\bloodhush.exe')) then Break;
      Sleep(100);
    end;
  if Step = usPostUninstall then
  begin
    RemoveFromStartup;
    Data := ExpandConstant('{localappdata}\app.bloodhush.desktop');
    if DirExists(Data) and (SuppressibleMsgBox('Delete your texts, settings and languages too?' + #13#10#13#10 + Data,
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES) then
      DelTree(Data, True, True, True)
    else
      // Only what the app can make again
      DelTree(ExpandConstant('{localappdata}\app.bloodhush.desktop\webview'), True, True, True);
  end;
end;

; ─────────────────────────────────────────────────────────────────────────────
;  FundTrail.iss — Inno Setup wizard installer for FundTrail (Windows)
;
;  Supersedes the minimal installer.iss. Wraps the PyInstaller output
;  dist\FundTrail.exe into a wizard-style installer: Welcome → License →
;  Install location → Ready → Installing → Finish, with Start Menu + optional
;  Desktop shortcuts and an "Apps & Features" uninstaller.
;
;  PREREQUISITES
;    1. Build the binary first:  build_exe.bat   (produces dist\FundTrail.exe)
;    2. Install Inno Setup 6 (free):  https://jrsoftware.org/isdl.php
;       or:  winget install --id JRSoftware.InnoSetup -e
;
;  COMPILE (produces dist\FundTrail_Setup.exe):
;       "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" FundTrail.iss
;    or right-click FundTrail.iss → "Compile", or open in the Inno Setup IDE → F9.
;
;  DATA SAFETY: runtime case data lives in %LOCALAPPDATA%\FundTrail (set by
;  run_exe.py), NEVER inside {app}. The installer touches only {app} and the
;  shortcuts, so reinstall / upgrade / uninstall all preserve existing case data.
; ─────────────────────────────────────────────────────────────────────────────

#define MyAppName "FundTrail"
#define MyAppVersion "3.1"
#define MyAppPublisher "Investigating Organisation"
#define MyAppExeName "FundTrail.exe"

[Setup]
; A FIXED AppId keeps upgrades in-place and the uninstall entry stable across
; versions. Do NOT change this GUID once shipped.
AppId={{6F3A1B2C-9D4E-4A77-B1F0-FA11D0CA5E01}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
; Shown in "Apps & Features" so officers can tell 3.0 from 3.1 at a glance.
AppVerName={#MyAppName} {#MyAppVersion}
; Written into the setup exe's file properties; Windows and AV tools read it.
VersionInfoVersion=3.1.0.0
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
; UPGRADE PATH (3.0 -> 3.1): with the AppId above unchanged, Setup finds the
; existing install in the registry and reuses its directory, so 3.1 replaces 3.0
; in place — one entry in "Apps & Features", shortcuts preserved, data untouched.
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
; Nothing to choose when upgrading — the location is already fixed. On a first
; install the page still appears.
DisableDirPage=auto
DisableProgramGroupPage=auto
; Show the proprietary licence as a wizard page (Welcome → License → ...).
LicenseFile=LICENSE
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
OutputDir=dist
OutputBaseFilename=FundTrail_Setup
; Fix: build optimisation — ultra64 gives a smaller installer than lzma2/max
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
; Fix: build optimisation — WebView2 + bundled Python need Windows 10+
MinVersion=10.0
; Fix: known bug — upgrading over a RUNNING 3.0 failed with a locked
; {app}\FundTrail.exe. Two mechanisms, belt and braces:
;   AppMutex          — matches the mutexes run_exe.py claims at startup
;                       (_claim_installer_mutex). Both namespaces are listed so
;                       detection works whether the app runs in the installing
;                       user's session or another one.
;   CloseApplications — Restart Manager closes anything still holding files under
;                       {app}, covering builds too old to create the mutex (3.0).
; NOTE: 3.0 has no mutex, so on the 3.0 -> 3.1 upgrade only Restart Manager fires.
; From 3.1 onward the mutex gives the cleaner "close the app to continue" prompt.
AppMutex=FundTrailAppMutex,Global\FundTrailAppMutex
CloseApplications=yes
CloseApplicationsFilter=*.exe,*.dll,*.pyd
RestartApplications=yes
; NOTE: no Python-presence [Code] check is needed — the PyInstaller bundle
; ships its own Python runtime inside dist\FundTrail\_internal.
; Install for all users into Program Files (data still per-user, see note above).
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
; Fix: Issue 5 — branded installer icon (same multi-size .ico the exe embeds)
SetupIconFile=main\static\img\fundtrail.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
; Default-checked desktop shortcut option on the "Select Additional Tasks" page.
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
; PyInstaller builds in one-DIR mode (faster startup — no per-launch extraction),
; so the whole dist\FundTrail\ folder ships. The launcher exe lands at
; {app}\FundTrail.exe (folder root), so the shortcuts below still point there.
Source: "dist\FundTrail\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
; Fix: exe "Not Responding" on machines without the WebView2 Evergreen runtime —
; bundle Microsoft's bootstrapper (downloaded by build_exe.bat) and install it when
; the runtime is missing. Guarded with ISPP so the script still compiles when the
; bootstrapper was not downloaded (the runtime install is then simply skipped).
#if FileExists("installer_assets\MicrosoftEdgeWebView2Setup.exe")
Source: "installer_assets\MicrosoftEdgeWebView2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: not IsWebView2Installed
#endif

[Icons]
; Start Menu entry.
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
; Optional Desktop shortcut (checkbox, checked by default via the task above).
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
#if FileExists("installer_assets\MicrosoftEdgeWebView2Setup.exe")
Filename: "{tmp}\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing Microsoft Edge WebView2 Runtime (required for the FundTrail window)…"; Check: not IsWebView2Installed
#endif
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

; NOTE: there is deliberately NO [UninstallDelete] entry for the data folder.
; Removing %LOCALAPPDATA%\FundTrail here would destroy the user's case database.

[Code]
// ── Upgrade detection ────────────────────────────────────────────────────────
// Reads the version Inno recorded for the previous install under this AppId.
// Both registry views are probed: the uninstall key lands in the 64-bit view on
// a 64-bit install, the 32-bit view otherwise.
function GetInstalledVersion(var Version: String): Boolean;
var
  Key: String;
begin
  Key := 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\' +
         '{6F3A1B2C-9D4E-4A77-B1F0-FA11D0CA5E01}_is1';
  Result := RegQueryStringValue(HKLM64, Key, 'DisplayVersion', Version) or
            RegQueryStringValue(HKLM32, Key, 'DisplayVersion', Version);
end;

// Confirms an in-place upgrade so the officer knows the case database survives,
// and stops an accidental downgrade over a newer build.
function InitializeSetup: Boolean;
var
  Installed: String;
  OldVer, NewVer: Int64;
  Delta: Integer;
begin
  Result := True;
  if not GetInstalledVersion(Installed) then
    Exit;  // clean machine — nothing to warn about

  // Numeric comparison, not string: '3.10' must outrank '3.9'.
  if not StrToVersion(Installed, OldVer) then
    Exit;  // unreadable version — say nothing, let the upgrade proceed
  StrToVersion('{#MyAppVersion}', NewVer);
  Delta := ComparePackedVersion(NewVer, OldVer);

  if Delta = 0 then
    Result := MsgBox('FundTrail ' + Installed + ' is already installed.'#13#10#13#10 +
                     'Reinstalling replaces the program files. Your cases and '+
                     'users are stored separately and are not affected.'#13#10#13#10 +
                     'Continue?', mbConfirmation, MB_YESNO) = IDYES
  else if Delta < 0 then
    Result := MsgBox('A newer FundTrail (' + Installed + ') is already installed. '+
                     'This installer is version {#MyAppVersion}.'#13#10#13#10 +
                     'Installing it will roll the program back. Continue?',
                     mbError, MB_YESNO) = IDYES
  else
    MsgBox('FundTrail ' + Installed + ' was found and will be upgraded to '+
           'version {#MyAppVersion} in place.'#13#10#13#10 +
           'Your existing cases, users and audit log are kept — they live in '+
           'your user profile, not in the program folder.',
           mbInformation, MB_OK);
end;

// Fix: exe "Not Responding" — without the WebView2 Evergreen runtime pywebview
// falls back to the legacy MSHTML engine, which renders FundTrail as a blank /
// frozen-looking window. Detect the runtime exactly as Microsoft documents:
// the 'pv' value under the EdgeUpdate client key (machine or per-user install).
function IsWebView2Installed: Boolean;
var
  Version: String;
begin
  Result :=
    RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) or
    RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) or
    RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version);
  if Result then
    Result := (Version <> '') and (Version <> '0.0.0.0');
end;

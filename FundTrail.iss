; ─────────────────────────────────────────────────────────────────────────────
;  FundTrail.iss — Inno Setup installer for FundTrail (Windows)
;
;  Rewritten lean: only proven, standard directives. The previous script's custom
;  Pascal version-compare (InitializeSetup / StrToVersion / ComparePackedVersion)
;  was removed — it was a compile risk and was never needed for the app to run.
;  In-place 3.0 -> 3.1 upgrade, running-app handling, and the WebView2 runtime
;  install are all still here.
;
;  PREREQUISITES
;    1. Build the binary first:  build_exe.bat   (produces dist\FundTrail\FundTrail.exe)
;    2. Install Inno Setup 6:  https://jrsoftware.org/isdl.php
;       or:  winget install --id JRSoftware.InnoSetup -e
;
;  COMPILE (produces dist\FundTrail_Setup.exe):
;    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" FundTrail.iss
;    or right-click FundTrail.iss -> Compile, or open in the IDE and press F9.
;
;  DATA SAFETY: runtime case data lives in %LOCALAPPDATA%\FundTrail (set by
;  run_exe.py), NEVER inside {app}. Install / upgrade / uninstall all preserve it.
; ─────────────────────────────────────────────────────────────────────────────

#define MyAppName "FundTrail"
#define MyAppVersion "3.1"
#define MyAppPublisher "Investigating Organisation"
#define MyAppExeName "FundTrail.exe"

[Setup]
; FIXED AppId — keeps upgrades in-place and the uninstall entry stable across
; versions. Never change this GUID once shipped.
AppId={{6F3A1B2C-9D4E-4A77-B1F0-FA11D0CA5E01}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
VersionInfoVersion=3.1.0.0
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
LicenseFile=LICENSE
UninstallDisplayIcon={app}\{#MyAppExeName}
UninstallDisplayName={#MyAppName}
OutputDir=dist
OutputBaseFilename=FundTrail_Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
; WebView2 + bundled Python need Windows 10+.
MinVersion=10.0
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=main\static\img\fundtrail.ico
; In-place upgrade: reuse the previous install's location, group and tasks so a
; 3.0 -> 3.1 upgrade stays one entry in "Apps & Features".
UsePreviousAppDir=yes
UsePreviousGroup=yes
UsePreviousTasks=yes
DisableDirPage=auto
DisableProgramGroupPage=auto
; Upgrading over a RUNNING copy used to fail on a locked FundTrail.exe. AppMutex
; matches the mutex run_exe.py claims at startup; CloseApplications lets Restart
; Manager close anything still holding files under {app} (covers 3.0, which has
; no mutex), and RestartApplications reopens them afterwards.
AppMutex=FundTrailAppMutex,Global\FundTrailAppMutex
CloseApplications=yes
RestartApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
; PyInstaller one-DIR build: the whole dist\FundTrail\ folder ships; the launcher
; lands at {app}\FundTrail.exe.
Source: "dist\FundTrail\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
; WebView2 Evergreen bootstrapper (downloaded by build_exe.bat). Guarded so the
; script still compiles when it was not downloaded — the runtime step is then
; simply skipped. Without the runtime, pywebview renders a blank/frozen window,
; which is the usual "installed but won't run" symptom.
#if FileExists("installer_assets\MicrosoftEdgeWebView2Setup.exe")
Source: "installer_assets\MicrosoftEdgeWebView2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall; Check: not IsWebView2Installed
#endif

[Icons]
; WorkingDir pinned to {app} so the exe always starts from its own folder.
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
#if FileExists("installer_assets\MicrosoftEdgeWebView2Setup.exe")
Filename: "{tmp}\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Installing Microsoft Edge WebView2 Runtime (required for the FundTrail window)…"; Check: not IsWebView2Installed
#endif
Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

; NOTE: deliberately NO [UninstallDelete] for the data folder — removing
; %LOCALAPPDATA%\FundTrail would destroy the user's case database.

[Code]
// Detect the WebView2 Evergreen runtime exactly as Microsoft documents: the 'pv'
// value under the EdgeUpdate client key (machine-wide or per-user). Without it
// pywebview falls back to legacy MSHTML and the window renders blank/frozen.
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

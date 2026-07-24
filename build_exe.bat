@echo off
setlocal EnableExtensions EnableDelayedExpansion
REM ─────────────────────────────────────────────────────────────────────────
REM Build FundTrail.exe on Windows. Run this AFTER updating any feature.
REM Output: dist\FundTrail.exe  (a build artifact — NOT committed to git)
REM
REM   Double-click build_exe.bat   (or run it from a Command Prompt)
REM ─────────────────────────────────────────────────────────────────────────
cd /d "%~dp0"

REM ─────────────────────────────────────────────────────────────────────────
REM RECOMMENDED Python: 3.11 or 3.12 (the app is tested on 3.11). Python 3.13/3.14
REM are very new and some wheels (pandas/pywebview) may lag. If a wheel below fails
REM to install, install Python 3.12 from python.org and re-run this script with it.
REM ─────────────────────────────────────────────────────────────────────────
echo [%date% %time%] Build started
echo Detected Python:
python --version

echo [%date% %time%] Installing build dependencies (PyInstaller + app requirements)...
python -m pip install --upgrade pip
if %errorlevel% neq 0 exit /b %errorlevel%
REM No version pins on the build tools: always pull the LATEST PyInstaller / pywebview
REM that pip can install for the Python in use. This avoids "Could not find a version
REM that satisfies the requirement ...==X" whenever a pinned build has no wheel yet.
python -m pip install --upgrade pyinstaller
if %errorlevel% neq 0 exit /b %errorlevel%
python -m pip install --upgrade pywebview
if %errorlevel% neq 0 exit /b %errorlevel%
python -m pip install -r main\requirements.txt
if %errorlevel% neq 0 exit /b %errorlevel%

echo.
REM Close any running FundTrail.exe and clear old build output FIRST. A still-running
REM app keeps dist\FundTrail\_internal\*.pyd locked, which makes PyInstaller fail with
REM "PermissionError: [WinError 5] Access is denied: ...\_internal\...pyd".
echo [%date% %time%] Closing any running FundTrail.exe and clearing old build output...
taskkill /f /im FundTrail.exe >nul 2>&1
rmdir /s /q build >nul 2>&1
rmdir /s /q dist  >nul 2>&1

echo.
REM Fix: build optimisation — abort BEFORE the slow PyInstaller step if app.py
REM does not even parse (catches syntax errors in seconds instead of minutes).
echo [%date% %time%] Pre-build syntax gate on main\app.py...
python -c "import ast; ast.parse(open('main/app.py',encoding='utf-8').read())" || (echo ABORT: app.py syntax error && exit /b 1)

echo [%date% %time%] Building FundTrail.exe (this can take a few minutes)...
python -m PyInstaller --noconfirm --clean FundTrail.spec

echo.
if exist "dist\FundTrail\FundTrail.exe" (
    echo ============================================================
    echo  Done.  Your app is:  dist\FundTrail\FundTrail.exe
    echo  Double-click it to run - keep it inside its folder.
    echo  Runtime data is stored in %%LOCALAPPDATA%%\FundTrail
    echo  and persists across rebuilds and installer upgrades.
    echo ============================================================

    REM Fix: exe "Not Responding" on machines without the WebView2 runtime — fetch
    REM Microsoft's Evergreen bootstrapper so FundTrail.iss can install it when the
    REM target machine lacks the runtime. Skipped silently if already downloaded;
    REM a failed download only skips the runtime check (installer still builds).
    if not exist installer_assets mkdir installer_assets
    if not exist "installer_assets\MicrosoftEdgeWebView2Setup.exe" (
        echo [%date% %time%] Downloading WebView2 Evergreen bootstrapper...
        powershell -NoProfile -Command "try { Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile 'installer_assets\MicrosoftEdgeWebView2Setup.exe' } catch { exit 1 }" || echo WARNING: WebView2 bootstrapper download failed - the installer will skip the runtime check.
    )

    REM Auto-compile the installer straight after the build, so FundTrail_Setup.exe
    REM always wraps the exe that was JUST rebuilt above. This is the whole reason
    REM "the installer shipped old features": the .iss had been compiled around a
    REM stale dist. ISCC is located on PATH first, then the standard Inno Setup dirs.
    REM Delayed expansion (!VAR!) is required — this runs inside a parenthesised block.
    if exist "FundTrail.iss" (
        set "ISCC_EXE="
        for /f "delims=" %%I in ('where ISCC 2^>nul') do if not defined ISCC_EXE set "ISCC_EXE=%%I"
        if not defined ISCC_EXE if exist "%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles(x86)%\Inno Setup 6\ISCC.exe"
        if not defined ISCC_EXE if exist "%ProgramFiles%\Inno Setup 6\ISCC.exe" set "ISCC_EXE=%ProgramFiles%\Inno Setup 6\ISCC.exe"

        if defined ISCC_EXE (
            echo [%date% %time%] Compiling installer with "!ISCC_EXE!"...
            "!ISCC_EXE!" "FundTrail.iss"
            if exist "dist\FundTrail_Setup.exe" (
                echo ============================================================
                echo  Installer built:  dist\FundTrail_Setup.exe
                echo ============================================================
            ) else (
                echo ERROR: ISCC ran but dist\FundTrail_Setup.exe was not produced -- scroll up for the compile error.
            )
        ) else (
            echo.
            echo ============================================================
            echo  Inno Setup not found. Build the installer yourself:
            echo    open FundTrail.iss in Inno Setup and press F9,
            echo    or right-click FundTrail.iss and choose Compile.
            echo  Or install it:  winget install --id JRSoftware.InnoSetup -e
            echo  Output will be:  dist\FundTrail_Setup.exe
            echo ============================================================
        )
    ) else (
        echo ERROR: FundTrail.iss is missing from this folder - pull the latest code first.
    )
) else (
    echo [%date% %time%] Build did NOT produce dist\FundTrail\FundTrail.exe -- scroll up for the error.
    echo Tip: if a module is missing, add it to hiddenimports in FundTrail.spec.
    pause
    exit /b 1
)
echo [%date% %time%] Build finished
pause

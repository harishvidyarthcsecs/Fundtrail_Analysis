#!/usr/bin/env bash
# build_appimage.sh — packages the PyInstaller dist/FundTrail folder into an AppImage
# Run this after build_exe.sh on Linux.

set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="FundTrail"
BINDIR="dist/${APP_NAME}"
BIN="$BINDIR/${APP_NAME}"

if [[ ! -f "$BIN" ]]; then
  echo "ERROR: $BIN not found. Run ./build_exe.sh first." >&2
  exit 1
fi

echo "[1/4] Preparing AppDir..."
APPDIR="dist/${APP_NAME}.AppDir"
rm -rf "$APPDIR"
mkdir -p "$APPDIR/usr/bin"
mkdir -p "$APPDIR/usr/share/applications"
mkdir -p "$APPDIR/usr/share/icons/hicolor/256x256/apps"

# Copy all the PyInstaller output into the AppDir
cp -R "$BINDIR/"* "$APPDIR/usr/bin/"
chmod +x "$APPDIR/usr/bin/${APP_NAME}"

echo "[2/4] Creating AppRun and .desktop files..."
# Create the AppRun script
cat > "$APPDIR/AppRun" << 'EOF'
#!/bin/bash
HERE="$(dirname "$(readlink -f "${0}")")"
export PATH="${HERE}/usr/bin:${PATH}"
exec "${HERE}/usr/bin/FundTrail" "$@"
EOF
chmod +x "$APPDIR/AppRun"

# Create the .desktop file
cat > "$APPDIR/FundTrail.desktop" << EOF
[Desktop Entry]
Name=FundTrail
Exec=FundTrail
Icon=fundtrail
Type=Application
Categories=Utility;
EOF

# Copy the icon
cp main/static/img/fundtrail_icon.png "$APPDIR/fundtrail.png"
cp main/static/img/fundtrail_icon.png "$APPDIR/usr/share/icons/hicolor/256x256/apps/fundtrail.png"

# AppImage requires a symlink to the .desktop file and icon at the root of AppDir
ln -s "FundTrail.desktop" "$APPDIR/FundTrail.desktop" 2>/dev/null || true
ln -s "fundtrail.png" "$APPDIR/.DirIcon" 2>/dev/null || true

echo "[3/4] Downloading appimagetool..."
APPIMAGETOOL="appimagetool-x86_64.AppImage"
if [[ ! -f "$APPIMAGETOOL" ]]; then
  wget -q https://github.com/AppImage/AppImageKit/releases/download/continuous/appimagetool-x86_64.AppImage -O "$APPIMAGETOOL"
  chmod +x "$APPIMAGETOOL"
fi

echo "[4/4] Building AppImage..."
# Pass VERSION so the AppImage name gets generated as FundTrail-1.0-x86_64.AppImage
VERSION="1.0" ARCH=x86_64 ./$APPIMAGETOOL --appimage-extract-and-run "$APPDIR" "dist/FundTrail-Linux-x86_64.AppImage"

echo "============================================================"
echo "  Done: dist/FundTrail-Linux-x86_64.AppImage"
echo "============================================================"

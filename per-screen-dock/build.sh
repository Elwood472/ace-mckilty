#!/bin/bash
# Builds McDock.app. Requires Xcode or the Xcode command line tools.
set -euo pipefail
cd "$(dirname "$0")"

if ! xcrun --find swiftc >/dev/null 2>&1; then
  echo "swiftc was not found. Install Xcode, then run: xcode-select --install" >&2
  exit 1
fi

SDK="$(xcrun --sdk macosx --show-sdk-path)"
MIN=14.0
APP="McDock.app"
BIN="$APP/Contents/MacOS/McDock"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
SOURCES=(../McDock/*.swift)

compile() {
  local arch="$1"
  local output="$2"
  swiftc \
    -sdk "$SDK" \
    -target "${arch}-apple-macos${MIN}" \
    -O \
    -whole-module-optimization \
    -parse-as-library \
    -framework AppKit \
    -framework SwiftUI \
    -framework ApplicationServices \
    -framework CoreGraphics \
    -framework ServiceManagement \
    "${SOURCES[@]}" \
    -o "$output"
}

if compile arm64 "$TMP/arm64" && compile x86_64 "$TMP/x64"; then
  lipo -create -output "$BIN" "$TMP/arm64" "$TMP/x64"
elif compile arm64 "$BIN"; then
  :
elif compile x86_64 "$BIN"; then
  :
else
  echo "The build failed." >&2
  exit 1
fi

cp ../McDock/Info.plist "$APP/Contents/Info.plist"
cp ../McDock/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
codesign --force --sign - "$APP"
echo "Built $APP"
echo "Open it with: open $APP"

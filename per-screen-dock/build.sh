#!/bin/bash
# Builds McDock.app the same way Xcode Run does (Debug).
# The old swiftc -O bundle was a different binary: same sources, but not the
# build that listed windows. Requires Xcode.
set -euo pipefail
cd "$(dirname "$0")"

APP="McDock.app"
PROJECT="../McDock.xcodeproj"
SCHEME="McDock"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if ! xcodebuild -version >/dev/null 2>&1; then
  echo "xcodebuild was not found. Install Xcode, then run: xcode-select --install" >&2
  exit 1
fi

# Debug matches the Xcode Run scheme. ENABLE_DEBUG_DYLIB=NO keeps the app
# standalone so it still runs after it is copied out of DerivedData.
xcodebuild \
  -project "$PROJECT" \
  -scheme "$SCHEME" \
  -configuration Debug \
  -derivedDataPath "$TMP/dd" \
  ENABLE_DEBUG_DYLIB=NO \
  build

rm -rf "$APP"
cp -R "$TMP/dd/Build/Products/Debug/McDock.app" "$APP"
echo "Built $APP with xcodebuild Debug, the same build Xcode runs."
echo "Open it with: open $APP"

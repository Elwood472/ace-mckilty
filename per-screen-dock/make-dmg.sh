#!/bin/bash
# Builds McDock.app and wraps it in a disk image with an Applications alias.
# Ad-hoc signed. A paid Apple Developer account is not required.
# Requires Xcode or the Xcode command line tools, on a Mac.
set -euo pipefail
cd "$(dirname "$0")"

./build.sh

DMG="McDock.dmg"
VOL="McDock"
STAGE="$(mktemp -d)"
MOUNT="$(mktemp -d)"
RW="$STAGE/rw.dmg"
ATTACHED=0

cleanup() {
  if [[ "$ATTACHED" -eq 1 ]]; then
    hdiutil detach "$MOUNT" >/dev/null 2>&1 || hdiutil detach "$MOUNT" -force >/dev/null 2>&1 || true
  fi
  rm -rf "$STAGE"
  rmdir "$MOUNT" 2>/dev/null || rm -rf "$MOUNT"
}
trap cleanup EXIT

hdiutil create -size 128m -fs HFS+ -volname "$VOL" "$RW" >/dev/null
hdiutil attach "$RW" -mountpoint "$MOUNT" -nobrowse >/dev/null
ATTACHED=1
cp -R "McDock.app" "$MOUNT/McDock.app"
# A disk-image copy can drop the code signature. Screen Recording and
# Accessibility are granted to that signature, so repair it when it no longer
# verifies. Quarantine on the image makes macOS run a translocated copy, and
# the toggles the user turned on for /Applications/McDock.app do not apply.
xattr -cr "$MOUNT/McDock.app" 2>/dev/null || true
if ! codesign --verify --strict "$MOUNT/McDock.app" >/dev/null 2>&1; then
  codesign --force --sign - "$MOUNT/McDock.app"
fi
ln -s /Applications "$MOUNT/Applications"
# The disk image itself uses the same icon. The app already carries it
# from build.sh, which is what Finder shows for McDock.app on the image.
if [[ -f "$MOUNT/McDock.app/Contents/Resources/AppIcon.icns" ]]; then
  cp "$MOUNT/McDock.app/Contents/Resources/AppIcon.icns" "$MOUNT/.VolumeIcon.icns"
  if command -v SetFile >/dev/null 2>&1; then
    SetFile -a C "$MOUNT"
  fi
fi
sync
hdiutil detach "$MOUNT" >/dev/null
ATTACHED=0

rm -f "$DMG"
hdiutil convert "$RW" -format UDZO -imagekey zlib-level=9 -o "McDock" >/dev/null

echo "Built $DMG"
echo "Open it with: open $DMG"
echo "Drag McDock onto Applications."

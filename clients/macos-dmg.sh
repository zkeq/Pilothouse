#!/bin/bash
# Build on macOS from the same signed app that ships in the updater.
set -euo pipefail
app=${1:?Pass the path to Pilothouse.app}
output=${2:?Pass the output .dmg path}
[[ "$output" == *.dmg && ! -e "$output" ]] || { echo "Expected a new .dmg path" >&2; exit 1; }
codesign --verify --deep --strict "$app"
archs=$(lipo -archs "$app/Contents/MacOS/Pilothouse")
[[ " $archs " == *" arm64 "* && " $archs " == *" x86_64 "* ]] || { echo "Expected universal app" >&2; exit 1; }
tmp=$(mktemp -d)
cleanup() {
  if mount | grep -Fq " on $tmp/mounted ("; then hdiutil detach "$tmp/mounted" || return; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
mkdir "$tmp/stage" "$tmp/mounted"
ditto "$app" "$tmp/stage/Pilothouse.app"
ln -s /Applications "$tmp/stage/Applications"
cp "$app/Contents/Resources/AppIcon.icns" "$tmp/stage/.VolumeIcon.icns"
SetFile -a C "$tmp/stage"
hdiutil create -fs HFS+ -volname Pilothouse -srcfolder "$tmp/stage" -format UDZO "$tmp/Pilothouse.dmg"
hdiutil verify "$tmp/Pilothouse.dmg" >/dev/null
hdiutil attach -readonly -nobrowse -mountpoint "$tmp/mounted" "$tmp/Pilothouse.dmg" >/dev/null
test "$(readlink "$tmp/mounted/Applications")" = /Applications
codesign --verify --deep --strict "$tmp/mounted/Pilothouse.app"
hdiutil detach "$tmp/mounted"
mv "$tmp/Pilothouse.dmg" "$output"
shasum -a 256 "$output"

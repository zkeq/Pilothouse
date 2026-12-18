#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "$*" >&2; exit 1; }
mode="${1:-}"
case "$mode" in
  check|archive|upload) ;;
  *) fail 'Usage: bash ios/testflight.sh check|archive|upload' ;;
esac

bundle=com.devtool.pilothouse
version=$(node -p "require('../desktop/mygo.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail 'Invalid marketing version'
common=(-project App/App.xcodeproj -scheme App -configuration Release
  -destination 'generic/platform=iOS' -derivedDataPath "$PWD/DerivedData"
  -packageAuthorizationProvider netrc -scmProvider system)

verify_app() {
  local app="$1" id release number runtime
  id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist")
  release=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist")
  number=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist")
  runtime=$(node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).appId" "$app/capacitor.config.json")
  [[ "$id" == "$bundle" && "$runtime" == "$bundle" ]] || fail 'Unexpected bundle ID'
  [[ "$release" == "$version" && -s "$app/public/index.html" ]] || fail 'Run npm run ios:sync first'
  echo "$id $release ($number)"
  if [[ "$mode" != check ]]; then
    [[ "$number" == "$BUILD_NUMBER" ]] || fail 'Unexpected archive build number'
    codesign --verify --deep --strict "$app"
    codesign -dv --verbose=4 "$app" 2>&1 | grep -Fx "TeamIdentifier=$TEAM_ID" || fail 'Unexpected signing team'
  fi
}

if [[ "$mode" == check ]]; then
  xcodebuild "${common[@]}" CODE_SIGNING_ALLOWED=NO build
  verify_app "$PWD/DerivedData/Build/Products/Release-iphoneos/App.app"
  exit 0
fi

[[ "${TEAM_ID:-}" =~ ^[A-Z0-9]{10}$ ]] || fail 'Set TEAM_ID to the Apple developer team ID'
[[ "${BUILD_NUMBER:-}" =~ ^[1-9][0-9]*$ ]] || fail 'Set BUILD_NUMBER to a positive integer'
mkdir -p build
archive="$PWD/build/Pilothouse-$version-$BUILD_NUMBER.xcarchive"
if [[ "$mode" == archive ]]; then
  [[ ! -e "$archive" ]] || fail "Archive exists: $archive"
  xcodebuild "${common[@]}" -allowProvisioningUpdates DEVELOPMENT_TEAM="$TEAM_ID" \
    CODE_SIGN_STYLE=Automatic CURRENT_PROJECT_VERSION="$BUILD_NUMBER" -archivePath "$archive" archive
fi
verify_app "$archive/Products/Applications/App.app"
if [[ "$mode" == upload ]]; then
  output=$(mktemp -d "$PWD/build/upload.XXXXXXXX")
  cat > "$output/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>testFlightInternalTestingOnly</key><false/>
</dict></plist>
PLIST
  xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$output/ExportOptions.plist" \
    -exportPath "$output/export" -allowProvisioningUpdates
fi

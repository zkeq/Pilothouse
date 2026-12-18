#!/usr/bin/env bash
# Each stage can run in a different Linux image sharing the checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
tag="${RELEASE_TAG:-${CNB_BRANCH:-}}"
tag="${tag#refs/tags/}"
if [[ ! $tag =~ ^v(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})$ ]]; then
  echo "Expected a stable vX.Y.Z tag, got: $tag" >&2
  exit 1
fi
version=${tag#v}
out="$PWD/release"
mkdir -p "$out"
case "${1:-}" in
  web)
    bash scripts/test-release.sh
    # Anchor the server build to the tagged commit (UTC), not the CI clock.
    date -u -d "@$(git log -1 --format=%ct)" "+$version-%Y%m%d0000" > "$out/VERSION"
    node -e 'const fs=require("node:fs"), f="./clients/desktop/mygo.json", c=require(f); c.version=process.argv[1]; fs.writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$version"
    (cd web && npm ci --no-audit --no-fund && npm run typecheck && node --test *.test.mjs && npm run build)
    (cd clients && npm ci --no-audit --no-fund && npm run assets && ./node_modules/.bin/cap sync android)
    cp web/dist/{install.sh,install-agent.sh,upgrade.sh} "$out/"
    ;;
  go)
    # MyGo skips the installer on Linux if makensis is absent.
    command -v makensis >/dev/null || { echo 'Install NSIS (makensis) in the Go build image' >&2; exit 1; }
    makensis -VERSION
    echo
    (cd server && go test ./...)
    bash scripts/build-server.sh "$out" "$(cat "$out/VERSION")"
    (cd clients/desktop && go tool mygo build -platform windows/amd64,darwin/universal)
    installer="clients/desktop/build/windows-amd64/pilothouse-setup-$version-amd64.exe"
    test -s "$installer" || { echo "MyGo did not generate $installer" >&2; exit 1; }
    cp "$installer" "$out/"
    ;;
  android)
    # CI never receives the production keystore. Also build an unsigned APK
    # from source for later offline signing if the local release is not ready.
    (cd clients/android && bash gradlew --no-daemon :app:assembleRelease)
    apk=clients/android/app/build/outputs/apk/release/app-release-unsigned.apk
    test -s "$apk"
    sdk="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
    tools=$(find "$sdk/build-tools" -name apksigner | sort -V | tail -1)
    test -x "$tools"
    signed="$out/pilothouse-$version.apk"
    if curl -fsSL --proto '=https' --proto-redir '=https' --max-time 60 -o "$signed" "https://server.dev-tool.cool/clients/pilothouse-$version.apk" &&
       "$tools" verify --print-certs "$signed" | grep -Fx 'Signer #1 certificate SHA-256 digest: 478a34ca8aa0164b7c8f5561835308f9e1577066552db4ac6b9243cf9a9e1dc4' &&
       "$(dirname "$tools")/aapt" dump badging "$signed" | grep -F "package: name='cool.devtool.pilothouse'" | grep -F "versionName='$version'"; then
      echo "Verified production APK"
    else
      rm -f "$signed"
      cp "$apk" "$out/pilothouse-$version-unsigned.apk"
    fi
    ;;
  package)
    # Ad hoc signing enables Apple Silicon execution without a CI signing identity.
    tools=$(mktemp -d)
    trap 'rm -rf -- "$tools"' EXIT
    curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' \
      https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz \
      -o "$tools/sign.tar.gz"
    echo "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002  $tools/sign.tar.gz" | sha256sum -c -
    tar -xzf "$tools/sign.tar.gz" -C "$tools"
    (cd clients/desktop/build/darwin-universal &&
      "$(find "$tools" -type f -name rcodesign -print -quit)" sign Pilothouse.app &&
      python3 -m zipfile -c "$out/pilothouse-$version-darwin-universal.zip" Pilothouse.app)
    cd "$out"
    test "$(find . -name 'pilothouse-linux-*' | wc -l)" -eq 15
    test -s "pilothouse-setup-$version-amd64.exe"
    test -s "pilothouse-$version.apk" || test -s "pilothouse-$version-unsigned.apk"
    sha256sum VERSION *.sh pilothouse-* > SHA256SUMS
    sha256sum -c SHA256SUMS
    ;;
  *) echo "Usage: release.sh web|go|android|package" >&2; exit 2 ;;
esac

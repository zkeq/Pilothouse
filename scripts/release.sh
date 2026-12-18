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
    # Switch repositories on transport errors. Compilation failures must fail
    # immediately, even if an APK from another build is already available.
    build_android() (
      cd clients/android
      local mirrors=(default google) args=() mirror delay=10 log
      if [[ ${PH_ANDROID_REGION:-} == cn ]]; then mirrors=(aliyun tencent google); fi
      log=$(mktemp)
      trap 'rm -f -- "$log"' EXIT
      for mirror in "${mirrors[@]}"; do
        if [[ $mirror != "${mirrors[0]}" ]]; then
          echo "Dependency download failed. Retrying in ${delay}s with $mirror."
          sleep "$delay"
          delay=$((delay * 2))
        fi
        if [[ $mirror != default ]]; then args=(--init-script ../../scripts/android-mirror.gradle); fi
        echo "Android Maven source: $mirror"
        if PH_MAVEN_MIRROR=$mirror bash gradlew --no-daemon --max-workers=2 "${args[@]}" :app:assembleRelease 2>&1 | tee "$log"; then
          return 0
        fi
        grep -Eiq 'Too Many Requests|status code (429|5[0-9][0-9])|Could not (GET|HEAD)|timed out|Connection reset|UnknownHostException' "$log" || return 1
      done
      return 1
    )
    build_android
    apk=clients/android/app/build/outputs/apk/release/app-release-unsigned.apk
    test -s "$apk"
    sdk="${ANDROID_HOME:-$ANDROID_SDK_ROOT}"
    tools="$sdk/build-tools/36.0.0/apksigner"
    if [[ ! -x $tools ]]; then tools=$(find "$sdk/build-tools" -name apksigner | sort -V | tail -1); fi
    test -x "$tools"
    signed="$out/pilothouse-$version.apk"
    # Hash the verified certificate itself, independent of the SDK's text labels.
    verify_android() {
      local cert package
      cert=$("$tools" verify --print-certs-pem "$signed" |
        tr -d '\r' | awk '/^-----BEGIN CERTIFICATE-----$/{active=1;next} /^-----END CERTIFICATE-----$/{active=0} active' |
        base64 -d | sha256sum) || { echo "Cannot verify APK signature" >&2; return 1; }
      [[ ${cert%% *} == 478a34ca8aa0164b7c8f5561835308f9e1577066552db4ac6b9243cf9a9e1dc4 ]] ||
        { echo "Unexpected APK signing certificate" >&2; return 1; }
      package=$("$(dirname "$tools")/aapt" dump badging "$signed" | sed -n '/^package: /p') || return 1
      [[ $package == "package: name='cool.devtool.pilothouse' "*"versionName='$version'"* ]] ||
        { echo "Unexpected APK package or version" >&2; return 1; }
    }
    if curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' --max-time 60 -o "$signed" "https://server.dev-tool.cool/clients/pilothouse-$version.apk" &&
       verify_android; then
      echo "Verified production APK"
    else
      echo "No matching signed APK. Publishing the unsigned build for offline signing." >&2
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

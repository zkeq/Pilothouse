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
# The website can stage a server patch while retaining signed client manifests.
# A tag without a matching staged version is still a normal full release.
server_only=false
if [[ -f distribution/releases/VERSION && $(<distribution/releases/VERSION) == "$version-"* ]]; then
  client_version=$(sed -nE 's/.*"version"[[:space:]]*:[[:space:]]*"([0-9.]+)".*/\1/p' distribution/clients/update-android.json)
  [[ -n $client_version ]] || exit 1
  if [[ $client_version != "$version" ]]; then server_only=true; fi
fi
case "${1:-}" in
  scope)
    if $server_only; then echo server; else echo full; fi
    ;;
  web)
    bash scripts/test-release.sh
    (cd web && npm ci --no-audit --no-fund && npm run typecheck && node --test *.test.mjs && npm run build)
    cp LICENSE web/dist/{install.sh,install-agent.sh,upgrade.sh} "$out/"
    if $server_only; then
      cp distribution/releases/VERSION distribution/clients/update-*.json "$out/"
      exit 0
    fi
    # Anchor the server build to the tagged commit (UTC), not the CI clock.
    date -u -d "@$(git log -1 --format=%ct)" "+$version-%Y%m%d0000" > "$out/VERSION"
    node -e 'const fs=require("node:fs"), f="./clients/desktop/mygo.json", c=require(f); c.version=process.argv[1]; fs.writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$version"
    (cd clients && npm ci --no-audit --no-fund && npm run assets && ./node_modules/.bin/cap sync android)
    ;;
  go)
    (cd server && go test ./...)
    bash scripts/build-server.sh "$out" "$(cat "$out/VERSION")"
    if $server_only; then
      cd "$out"
      test "$(find . -name 'pilothouse-linux-*' | wc -l)" -eq 15
      sha256sum LICENSE VERSION *.sh pilothouse-linux-* update-*.json > SHA256SUMS
      sha256sum -c SHA256SUMS
      exit 0
    fi
    # MyGo skips the installer on Linux if makensis is absent.
    command -v makensis >/dev/null || { echo 'Install NSIS (makensis) in the Go build image' >&2; exit 1; }
    makensis -VERSION
    echo
    (cd clients/desktop && go tool mygo build -platform windows/amd64,darwin/universal)
    installer="clients/desktop/build/windows-amd64/pilothouse-setup-$version-amd64.exe"
    test -s "$installer" || { echo "MyGo did not generate $installer" >&2; exit 1; }
    cp "$installer" "$out/"
    ;;
  android)
    if $server_only; then exit 0; fi
    # Sign this runner's Gradle output in a separate, secret-scoped step.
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
    ;;
  package)
    if $server_only; then exit 0; fi
    # Ad hoc signing enables Apple Silicon execution without a CI signing identity.
    tools=$(mktemp -d)
    trap 'rm -rf -- "$tools"' EXIT
    curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' \
      https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz \
      -o "$tools/sign.tar.gz"
    echo "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002  $tools/sign.tar.gz" | sha256sum -c -
    tar -xzf "$tools/sign.tar.gz" -C "$tools"
    (cd clients/desktop/build/darwin-universal &&
      "$(find "$tools" -type f -name rcodesign -print -quit)" sign Pilothouse.app)
    cd "$out"
    test "$(find . -name 'pilothouse-linux-*' | wc -l)" -eq 15
    test -s "pilothouse-setup-$version-amd64.exe"
    ;;
  sign)
    if $server_only; then exit 0; fi
    : "${PH_CLIENT_SIGNING:?Configure PH_CLIENT_SIGNING in the release secrets}"
    export PH_RELEASE_NOTES="${PH_RELEASE_NOTES:-$(git log -1 --format=%s)}"
    /usr/bin/python3 clients/release.py
    unset PH_CLIENT_SIGNING
    cp clients/out/{update-android.json,update-windows-amd64.json,update-darwin-universal.json} "$out/"
    cp clients/out/pilothouse-"$version"{.apk,-windows-amd64.tar.gz,-darwin-universal.tar.gz,-darwin-universal.zip} "$out/"
    cd "$out"
    test -s "pilothouse-$version.apk"
    sha256sum LICENSE VERSION *.sh pilothouse-* update-*.json > SHA256SUMS
    sha256sum -c SHA256SUMS
    ;;
  *) echo "Usage: release.sh scope|web|go|android|package|sign" >&2; exit 2 ;;
esac

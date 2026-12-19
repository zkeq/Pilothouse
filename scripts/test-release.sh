#!/usr/bin/env bash
# Exercise the standalone installer with inert commands and a local test payload.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
for script in web/public/install.sh server/internal/app/upgrade.sh; do
  bash -n "$script"
  sed -n '/^release_arch()/,/^fetch_release()/p; /^fetch_release()/,/^}/ { /^fetch_release()/!p; }' "$script" > "$work/$(basename "$script")"
done
cmp "$work/install.sh" "$work/upgrade.sh"
source "$work/install.sh"
for pair in x86_64:amd64 i686:386 armv5tel:arm armv6l:armv6 armv7l:armv7 aarch64:arm64 \
  loongarch64:loong64 mips:mips mipsel:mipsle mips64:mips64 mips64el:mips64le \
  powerpc64:ppc64 ppc64le:ppc64le riscv64:riscv64 s390x:s390x; do
  [[ $(PILOTHOUSE_ARCH="${pair%:*}" release_arch) == "${pair#*:}" ]]
done
if PILOTHOUSE_ARCH=unknown release_arch; then exit 1; fi
export PILOTHOUSE_BIN_DIR="$work/bin" PILOTHOUSE_ARCH=amd64 PILOTHOUSE_RELEASE_SOURCE=auto
unset PILOTHOUSE_BASE_URL
export work
cat > "$work/payload" <<'PAYLOAD'
#!/bin/bash
case "$1" in
  version) echo 'pilothouse 0.1.3-202612180000' ;;
  setup) shift; echo "$*" > "$work/setup" ;;
esac
PAYLOAD
uname() { echo Linux; }
id() { echo 0; }
systemctl() { return 1; }
curl() {
  echo "$*" >> "$work/requests"
  case "$*" in
    *cdn-cgi*) if [[ $mode == timeout ]]; then return 28; fi; echo "loc=$country" ;;
    *VERSION*) if [[ $mode == private && $* != *server.dev-tool.cool* ]]; then return 22; fi; echo '0.1.3-202612180000' ;;
    *SHA256SUMS*) if [[ $mode == missing && $* != *server.dev-tool.cool* ]]; then return 22; fi; sha256sum "$work/payload" | awk '{print $1 "  pilothouse-linux-amd64"}' ;;
    *pilothouse-linux-amd64*)
      if [[ $mode == corrupt ]]; then
        echo invalid > "${!#}"
      elif [[ $mode == interrupted ]]; then
        if [[ ! -e $work/partial ]]; then
          head -c 20 "$work/payload" > "${!#}"
          touch "$work/partial"
          return 18
        fi
        [[ "$*" == *"--continue-at -"* && $(wc -c < "${!#}") == 20 ]] || return 22
        tail -c +21 "$work/payload" >> "${!#}"
      else
        cp "$work/payload" "${!#}"
      fi ;;
    *) return 1 ;;
  esac
}
export -f uname id systemctl curl
for scenario in CN:cnb.cool US:github.com XX:cnb.cool CN:private US:missing US:corrupt CN:interrupted; do
  export country="${scenario%:*}" mode="${scenario#*:}"
  : > "$work/requests"
  : > "$work/setup"
  if bash web/public/install.sh --no-agent > "$work/output" 2>&1; then
    [[ $mode != corrupt && $(cat "$work/setup") == --no-agent ]]
  else
    [[ $mode == corrupt && ! -s "$work/setup" ]]
  fi
  case "$mode" in
    private|missing) grep -q 'server.dev-tool.cool/releases/pilothouse-linux-amd64' "$work/requests" ;;
    corrupt) grep -q '校验失败' "$work/output" ;;
    interrupted) grep -q 'curl 18' "$work/output" ;;
    *) grep -q "$mode/.*/latest/download/VERSION" "$work/requests"
       grep -q "$mode/.*/download/v0.1.3/pilothouse-linux-amd64" "$work/requests" ;;
  esac
done
echo "Release sources, fallback, checksums and CPU aliases verified"

check_setup() {
  export country=$1 mode=$2
  local expected=$3 probes=1
  shift 3
  : > "$work/requests"
  echo "not called" > "$work/setup"
  bash web/public/install.sh "$@" > "$work/output" 2>&1
  [[ $(cat "$work/setup") == "$expected" ]]
  if [[ $PILOTHOUSE_RELEASE_SOURCE != auto ]]; then probes=0; fi
  [[ $(grep -c 'cdn-cgi/trace' "$work/requests") == "$probes" ]]
}
check_setup CN ok --mirror
check_setup US ok ''
check_setup XX ok --mirror
check_setup US timeout --mirror
check_setup CN private '--mirror --listen :7540' --listen :7540
check_setup US missing ''
check_setup US ok --mirror --mirror
check_setup CN ok --mirror --mirror
check_setup CN ok --mirror=false --mirror=false
check_setup CN ok --no-agent --no-agent
PILOTHOUSE_RELEASE_SOURCE=mirror check_setup CN ok ''
PILOTHOUSE_RELEASE_SOURCE=cnb check_setup US ok --mirror --mirror
echo "Agent mirror selection, single probe and setup overrides verified"

# Exercise the actual Android stage in isolation. A runner must never substitute
# an existing release for the APK it compiled, even on a Gradle failure.
mkdir -p "$work/scripts" "$work/clients/android"
cp scripts/release.sh "$work/scripts/"
cat > "$work/clients/android/gradlew" <<'GRADLE'
set -eu
echo "$PH_MAVEN_MIRROR" >> "$work/attempts"
case "$scenario" in
  compile_error) echo 'Compilation failed'; exit 1 ;;
  limited) if [[ $PH_MAVEN_MIRROR == aliyun ]]; then echo 'HTTP status code 429'; exit 1; fi ;;
esac
dir=app/build/outputs/apk/release
mkdir -p "$dir"
echo "compiled by $PH_MAVEN_MIRROR" > "$dir/app-release-unsigned.apk"
GRADLE
(
  export PH_ANDROID_REGION=cn RELEASE_TAG=v1.2.3
  curl() { touch "$work/unexpected-download"; return 1; }
  sleep() { echo "$1" >> "$work/backoff"; }
  export -f curl sleep
  export scenario=limited
  bash "$work/scripts/release.sh" android
  [[ $(cat "$work/clients/android/app/build/outputs/apk/release/app-release-unsigned.apk") == "compiled by tencent" ]]
  [[ ! -e "$work/release/pilothouse-1.2.3-unsigned.apk" ]]
  [[ $(cat "$work/attempts") == $'aliyun\ntencent' && $(cat "$work/backoff") == 10 ]]
  export scenario=compile_error
  : > "$work/attempts"
  if bash "$work/scripts/release.sh" android; then exit 1; fi
  [[ $(cat "$work/attempts") == aliyun && ! -e "$work/unexpected-download" ]]
)
echo "Android build output and network-only retries verified"

# An older mirror manifest must never suppress the new tag's client build.
(
  export RELEASE_TAG=v1.2.4
  mkdir -p "$work/distribution/"{clients,releases}
  echo '1.2.4-202612191200' > "$work/distribution/releases/VERSION"
  echo '{"version":"1.2.3"}' > "$work/distribution/clients/update-android.json"
  export scenario=ok PH_ANDROID_REGION=cn
  : > "$work/attempts"
  bash "$work/scripts/release.sh" android
  [[ $(cat "$work/attempts") == aliyun ]]
)
echo "Paired release build verified"

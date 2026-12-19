#!/usr/bin/env bash
# Pilothouse installer
#   curl -fsSL https://server.dev-tool.cool/install.sh | sudo bash
# Append -s -- to pass setup flags such as --mirror, --mirror=false or --listen :7241.
# Without --listen or automatic ACME, setup picks an available port in 6000-7999.
# Fetch the latest stable release. Private repositories also have a public
# release mirror so installation never requires a CNB token.
set -euo pipefail

BIN_DIR="${PILOTHOUSE_BIN_DIR:-/usr/local/bin}"

say() { printf '\033[38;5;179m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31m错误:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || die "目前只支持 Linux 服务器"
command -v curl >/dev/null 2>&1 || die "需要 curl"
command -v sha256sum >/dev/null 2>&1 || die "需要 sha256sum"
download() {
  curl -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 8 --max-time 180 --max-filesize 67108864 "$@"
}

release_arch() {
  local machine="${PILOTHOUSE_ARCH:-$(uname -m)}" endian
  case "$machine" in
    x86_64|amd64) echo amd64 ;;
    i[3-6]86|386) echo 386 ;;
    aarch64|arm64) echo arm64 ;;
    armv7*|armv8l|armhf) echo armv7 ;;
    armv6*) echo armv6 ;;
    armv5*|arm|armel) echo arm ;;
    loongarch64|loong64) echo loong64 ;;
    ppc64le|powerpc64le) echo ppc64le ;;
    ppc64|powerpc64) echo ppc64 ;;
    riscv64|s390x|mipsle|mips64le) echo "$machine" ;;
    mipsel|mips64el) echo "${machine%el}le" ;;
    mips|mips64)
      if [[ -n ${PILOTHOUSE_ARCH:-} ]]; then echo "$machine"; return; fi
      # uname often omits the byte order. EI_DATA in the shell ELF is 1 for LE.
      endian=$(od -An -tu1 -j5 -N1 /bin/sh | tr -d '[:space:]') || return 1
      case "$endian" in 1) echo "${machine}le" ;; 2) echo "$machine" ;; *) return 1 ;; esac ;;
    *) return 1 ;;
  esac
}

# Keep this block in sync in install.sh and upgrade.sh.
resolve_release() {
  local source="${PILOTHOUSE_RELEASE_SOURCE:-auto}" loc repo
  # Keep the regional preference even if the release falls back to the website.
  auto_mirror=0
  local pattern='^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}-[0-9]{12}$'
  base=https://server.dev-tool.cool/releases
  if [[ -n ${PILOTHOUSE_BASE_URL:-} ]]; then
    base="${PILOTHOUSE_BASE_URL%/}/releases"
    source=mirror
  fi
  if [[ $source == auto ]]; then
    loc=$(curl -fsS --proto '=https' --max-time 3 --max-filesize 4096 https://www.cloudflare.com/cdn-cgi/trace 2>/dev/null | sed -n 's/^loc=\([A-Z][A-Z]\)$/\1/p') || loc=''
    case "$loc" in CN|XX|'') source=cnb; auto_mirror=1 ;; *) source=github ;; esac
  fi
  case "$source" in
    cnb) repo=https://cnb.cool/onmicrosoft/Pilothouse/-/releases ;;
    github) repo=https://github.com/zkeq/Pilothouse/releases ;;
    mirror) repo='' ;;
    *) echo "PILOTHOUSE_RELEASE_SOURCE 必须为 auto、cnb、github 或 mirror" >&2; return 1 ;;
  esac
  if [[ -n $repo ]] && latest=$(download --retry 0 --max-time 10 --max-filesize 128 "$repo/latest/download/VERSION" 2>/dev/null) && [[ $latest =~ $pattern ]]; then
    # Pin all further requests, even if latest changes during installation.
    base="$repo/download/v${latest%-*}"
  else
    latest=$(download --max-time 12 --max-filesize 128 "$base/VERSION") || return 1
  fi
  [[ $latest =~ $pattern ]]
}

# Retry unavailable assets from the same version on the site. Never retry a
# failed integrity check against a different source.
fetch_asset() {
  local from=$1 attempt rc size=0 previous stalls=0
  expected=$(download --retry 2 --max-time 15 "$from/SHA256SUMS" | awk -v name="$file" '$2==name || $2=="*"name {print $1}') || return 1
  [[ $expected =~ ^[a-f0-9]{64}$ ]] || return 1
  # Never resume across sources. Older curl --retry does not handle partial
  # transfers (18) and can discard bytes on timeout. Resume explicitly.
  : > "$tmp" || return 1
  for ((attempt=1; attempt<=10; attempt++)); do
    if download --retry 0 --max-time 75 --speed-limit 1024 --speed-time 20 \
        --continue-at - "$from/$file" -o "$tmp"; then
      return 0
    else
      rc=$?
    fi
    case $rc in
      6|7|18|28|35|52|55|56|92) ;;
      33) : > "$tmp" || return 1 ;; # No Range support on this host.
      *) return 1 ;;
    esac
    previous=$size
    size=$(wc -c < "$tmp") || return 1
    if (( size > previous )); then stalls=0; else stalls=$((stalls+1)); fi
    if (( stalls >= 3 || attempt == 10 || size >= 67108864 )); then return 1; fi
    echo "下载中断（curl $rc），已收到 $size 字节，准备重试" >&2
    sleep $((stalls+1))
  done
  return 1
}

fetch_release() {
  local mirror=https://server.dev-tool.cool/releases
  if fetch_asset "$base"; then return; fi
  [[ -z ${PILOTHOUSE_BASE_URL:-} && $base != "$mirror" ]] || return 1
  [[ $(download --max-filesize 128 "$mirror/VERSION") == "$latest" ]] || return 1
  echo "发布附件不可用，改用同版本官网镜像" >&2
  fetch_asset "$mirror"
}

ARCH=$(release_arch) || die "不支持的架构 $(uname -m)"
resolve_release || die "无法获取有效的最新版本"
version=$latest

# Explicit Go boolean flags take precedence, including --mirror=false.
for arg in "$@"; do
  case "$arg" in
    -mirror|--mirror|-mirror=*|--mirror=*|-no-agent|--no-agent|-no-agent=true|--no-agent=true) auto_mirror=0 ;;
  esac
done
if (( auto_mirror )); then
  set -- --mirror "$@"
fi

if [ "$(id -u)" -ne 0 ]; then
  say "当前不是 root：将安装到 ~/.local/bin，且不会注册 systemd 服务"
  BIN_DIR="$HOME/.local/bin"
fi
mkdir -p "$BIN_DIR"

file="pilothouse-linux-$ARCH"
say "下载 $version  $base/$file"
tmp="$(mktemp "$BIN_DIR/.pilothouse.XXXXXX")"
trap 'rm -f -- "$tmp"' EXIT
fetch_release || die "下载发布包或校验值失败"
actual=$(sha256sum "$tmp")
[[ ${actual%% *} == "$expected" ]] || die "安装包校验失败，原版本未改变"
chmod +x "$tmp"
[[ $("$tmp" version) == "pilothouse $version" ]] || die "安装包版本不匹配"
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet pilothouse 2>/dev/null; then
  say "停止正在运行的 pilothouse 以便升级"
  systemctl stop pilothouse || true
fi
mv "$tmp" "$BIN_DIR/pilothouse"
trap - EXIT
say "已安装 $("$BIN_DIR/pilothouse" version)"

exec "$BIN_DIR/pilothouse" setup "$@"

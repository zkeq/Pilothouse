#!/usr/bin/env bash
# Used both for the first migration and by the detached upgrade service.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
bin=/usr/local/bin/pilothouse
run=/run/pilothouse-upgrade
unit=pilothouse.service
target="" tmp="" switched=0 reason="升级失败，请检查服务日志"

report() {
  printf '%s\t%s\t%s\t%s\n' "$1" "$target" "$(date +%s)" "$2" > "$run/status.tmp"
  mv -f "$run/status.tmp" "$run/status"
  echo "==> $2"
}
running() {
  local pid
  systemctl is-active --quiet "$unit" || return 1
  pid=$(systemctl show -p MainPID "$unit") || return 1
  pid=${pid#MainPID=}
  [[ "$pid" =~ ^[1-9][0-9]*$ && /proc/$pid/exe -ef "$bin" ]]
}
finish() {
  local rc=$?
  set +e
  if (( rc != 0 )); then
    if (( switched )); then
      systemctl reset-failed "$unit" >/dev/null 2>&1
      if mv -fT "$bin.previous" "$bin" && systemctl restart "$unit" && running; then
        report rolled_back "新版本启动失败，已恢复原版本"
      else
        report failed "自动恢复失败，请检查 systemctl status pilothouse 和原程序备份"
      fi
    else
      report failed "$reason"
    fi
  fi
  if [[ -n "$tmp" ]]; then rm -f -- "$tmp"; fi
  exit "$rc"
}
download() {
  curl --proto '=https' --proto-redir '=https' -fsSL --retry 1 --connect-timeout 10 --max-time 120 --max-filesize 67108864 "$@"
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

main() {
  [[ $(id -u) == 0 ]] || { echo "请用 sudo 运行升级脚本" >&2; return 1; }
  umask 077
  mkdir -p "$run"
  exec 9>"$run/lock"
  flock -n 9 || { echo "已有升级任务正在运行" >&2; return 1; }
  trap finish EXIT
  trap 'exit 1' INT TERM
  reason="请检查默认安装路径和 pilothouse.service 是否在运行"
  running || return 1
  local arch latest current pattern file expected actual base
  arch=$(release_arch) || { reason="暂不支持此架构"; return 1; }
  reason="无法获取最新 Release 或官方镜像版本"
  report checking "正在检查版本"
  resolve_release
  pattern='^[0-9]+\.[0-9]+\.[0-9]+-[0-9]{12}$'
  reason="发布版本已变化或无法识别，请重新检查"
  [[ $latest =~ $pattern && ( -z "${1:-}" || $latest == "$1" ) ]] || return 1
  target=$latest
  current=$("$bin" version)
  current=${current#pilothouse }
  [[ $current =~ $pattern ]] || return 1
  if [[ $current == "$target" ]]; then report done "已是最新版本 $target"; return 0; fi
  reason="当前版本高于发布版本，已取消升级"
  [[ $(printf '%s\n%s\n' "$current" "$target" | sort -V | tail -1) == "$target" ]] || return 1
  file="pilothouse-linux-$arch"
  report downloading "正在下载 $target"
  reason="未能完整下载安装包或校验清单，原版本仍在运行，请检查网络后重试"
  tmp=$(mktemp "$bin.next.XXXXXX")
  fetch_release || return 1
  report verifying "正在校验安装包"
  reason="安装包校验失败，原版本仍在运行"
  actual=$(sha256sum "$tmp")
  [[ ${actual%% *} == "$expected" ]] || return 1
  chmod 755 "$tmp"
  [[ $("$tmp" version) == "pilothouse $target" ]] || return 1
  reason="备份或替换程序失败，请检查安装目录"
  running || return 1
  if [[ ! "$bin.previous" -ef "$bin" ]]; then ln -fT "$bin" "$bin.previous"; fi
  report restarting "正在重启服务，稍后自动重连"
  mv -fT "$tmp" "$bin"
  switched=1
  # Type=notify waits for READY=1 after the listener is bound.
  systemctl restart "$unit"
  sleep 2
  running || return 1
  switched=0
  report done "已升级到 $target"
}
if [[ ${1:-} == --latest ]]; then
  resolve_release
  echo "$latest"
else
  main "$@"
fi

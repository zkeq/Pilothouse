#!/usr/bin/env bash
# Used both for the first migration and by the detached upgrade service.
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
base=https://server-management-cli.netlify.app/releases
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
  curl --proto '=https' -fsS --retry 1 --connect-timeout 10 --max-time 120 --max-filesize 67108864 "$@"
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
  case "$(uname -m)" in
    x86_64|amd64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) reason="暂不支持此架构"; return 1 ;;
  esac
  reason="获取版本失败，请检查服务器到 Netlify 的网络"
  report checking "正在检查版本"
  local latest current pattern file expected actual
  latest=$(download "$base/VERSION")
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
  reason="下载安装包或校验文件失败，原版本仍在运行"
  expected=$(download "$base/SHA256SUMS?v=$target" | awk -v name="$file" '$2==name {print $1}')
  [[ $expected =~ ^[a-f0-9]{64}$ ]] || return 1
  tmp=$(mktemp "$bin.next.XXXXXX")
  download "$base/$file?v=$target" -o "$tmp"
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
main "$@"

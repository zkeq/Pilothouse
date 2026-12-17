#!/usr/bin/env bash
# Pilothouse installer
#   curl -fsSL https://server-management-cli.netlify.app/install.sh | sudo bash -s -- [--sslip] [--domain ops.example.com] [--mirror] [--listen :7241]
# Without --listen or automatic ACME, setup picks an available port in 6000-7999.
# Downloads the pilothouse binary, installs oh-my-pi, registers a systemd
# service and prints the connection code for the web / mobile client.
set -euo pipefail

BASE_URL="${PILOTHOUSE_BASE_URL:-https://server-management-cli.netlify.app}"
BIN_DIR="${PILOTHOUSE_BIN_DIR:-/usr/local/bin}"

say() { printf '\033[38;5;179m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31m错误:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || die "目前只支持 Linux 服务器"
case "$(uname -m)" in
  x86_64|amd64) ARCH=amd64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "不支持的架构 $(uname -m)" ;;
esac
command -v curl >/dev/null 2>&1 || die "需要 curl"

if [ "$(id -u)" -ne 0 ]; then
  say "当前不是 root：将安装到 ~/.local/bin，且不会注册 systemd 服务"
  BIN_DIR="$HOME/.local/bin"
fi
mkdir -p "$BIN_DIR"

URL="$BASE_URL/releases/pilothouse-linux-$ARCH"
say "下载 $URL"
TMP="$(mktemp)"
if ! curl -fL --retry 3 --progress-bar "$URL" -o "$TMP"; then
  rm -f "$TMP"
  die "下载失败。也可以从源码构建：cd server && go build -o pilothouse ./cmd/pilothouse"
fi
chmod +x "$TMP"
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet pilothouse 2>/dev/null; then
  say "停止正在运行的 pilothouse 以便升级"
  systemctl stop pilothouse || true
fi
mv "$TMP" "$BIN_DIR/pilothouse"
say "已安装 $("$BIN_DIR/pilothouse" version)"

exec "$BIN_DIR/pilothouse" setup "$@"

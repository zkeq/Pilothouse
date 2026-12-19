#!/usr/bin/env bash
# Used by setup, the UI installer and existing servers that only need Agent repair.
set -euo pipefail

fail() { printf '错误：%s\n' "$*" >&2; exit 1; }

need_unzip() {
  command -v unzip >/dev/null 2>&1 && return
  (apt-get update -qq && apt-get install -y -qq unzip) || yum install -y unzip || dnf install -y unzip || apk add --no-cache unzip
}

# The npm distribution of oh-my-pi needs Bun 1.4.4 or newer.
compatible_bun() {
  local v
  [ -x "$1" ] && v="$("$1" --version 2>/dev/null)" || return 1
  [[ "$v" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+) ]] || return 1
  local major="${BASH_REMATCH[1]}" minor="${BASH_REMATCH[2]}" patch="${BASH_REMATCH[3]}"
  (( major > 1 || (major == 1 && (minor > 4 || (minor == 4 && patch >= 4))) ))
}

install_bun() {
  echo "==> 安装 Bun 到 $BUN_INSTALL_BIN"
  if command -v npm >/dev/null 2>&1 && [ "$mirror" = 1 ]; then
    # npm's configured global prefix can be outside the systemd PATH.
    npm install --global --prefix "$BUN_INSTALL" --bin-links=true --include=optional \
      --no-audit --no-fund --registry "$NPM_CONFIG_REGISTRY" bun
  else
    need_unzip
    curl -fsSL https://bun.sh/install | bash
  fi
  hash -r
}

# A failed optional download does not make Bun's global install fail. Use the
# addon's exact dependency from the installed loader, not the CLI's latest tag.
repair_native() {
  local bun=$1 omp=$2 mirror=$3 package registry
  package=$(OMP_ENTRY="$omp" "$bun" -e '
    const entry = require("node:fs").realpathSync(process.env.OMP_ENTRY);
    const fromOmp = require("node:module").createRequire(entry);
    const core = fromOmp("@oh-my-pi/pi-natives/package.json");
    const leaf = "@oh-my-pi/pi-natives-" + process.platform + "-" + process.arch;
    const version = core.optionalDependencies?.[leaf];
    if (typeof version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(version)) {
      console.error("当前 pi-natives 未声明可补装的依赖 " + leaf);
      process.exit(1);
    }
    console.log(leaf + "@" + version);
  ') || return 1
  [[ $package =~ ^@oh-my-pi/pi-natives-[a-z0-9]+-[a-z0-9]+@[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1

  echo "==> 自动补装 $package"
  if [[ $mirror == 1 ]]; then
    if "$bun" install -g "$package" && omp_version=$("$omp" --version) && [[ -n $omp_version ]]; then
      return 0
    fi
    echo "==> 镜像补装未成功，改用 npm 官方源"
  fi
  registry=https://registry.npmjs.org
  BUN_CONFIG_REGISTRY=$registry NPM_CONFIG_REGISTRY=$registry \
    "$bun" install -g --no-cache --registry "$registry" "$package" || return 1
  omp_version=$("$omp" --version)
}

main() {
  local mirror=0 bun_bin bun_version omp_bin omp_version candidate startup_error
  for arg in "$@"; do
    case "$arg" in
      --mirror) mirror=1 ;;
      *) fail "不支持的参数 $arg" ;;
    esac
  done
  if [ "$mirror" = 1 ]; then
    export BUN_CONFIG_REGISTRY=https://registry.npmmirror.com
    export NPM_CONFIG_REGISTRY="$BUN_CONFIG_REGISTRY"
    echo "使用国内镜像 registry.npmmirror.com"
  fi
  : "${HOME:?缺少 HOME 环境变量}"
  export BUN_INSTALL="$HOME/.bun"
  export BUN_INSTALL_BIN="$BUN_INSTALL/bin"
  export PATH="$BUN_INSTALL_BIN:$HOME/.local/bin:/usr/local/bin:$PATH"
  mkdir -p "$BUN_INSTALL_BIN"
  # A login shell's temporary PATH is not inherited by systemd.
  bun_bin=""
  for candidate in "$BUN_INSTALL_BIN/bun" "$HOME/.local/bin/bun" /usr/local/bin/bun /usr/bin/bun; do
    if compatible_bun "$candidate"; then
      bun_bin="$candidate"
      break
    fi
  done
  if [ -z "$bun_bin" ]; then
    install_bun
    bun_bin="$BUN_INSTALL_BIN/bun"
  fi
  [ -x "$bun_bin" ] || fail "安装结束后找不到 $bun_bin，请检查 npm 的 bin-links 配置及目录权限。"
  bun_version="$("$bun_bin" --version)" || fail "$bun_bin 无法运行，请检查 CPU 架构与系统库。"
  compatible_bun "$bun_bin" || fail "需要 Bun 1.4.4 或以上版本，检测到 ${bun_version:-未知}。"
  export PATH="${bun_bin%/*}:$PATH"
  echo "==> Bun $bun_version ($bun_bin)"
  echo "==> 安装 oh-my-pi (@oh-my-pi/pi-coding-agent)"
  "$bun_bin" install -g @oh-my-pi/pi-coding-agent
  omp_bin="$BUN_INSTALL_BIN/omp"
  [ -x "$omp_bin" ] || fail "未生成 $omp_bin，请检查上面的安装输出。"
  if ! omp_version="$("$omp_bin" --version 2>&1)"; then
    if [[ $omp_version != *"Failed to load pi_natives native addon"* ]]; then
      printf '%s\n' "$omp_version" >&2
      fail "$omp_bin 启动失败，请检查上面的运行错误。"
    fi
    startup_error=$omp_version
    if ! repair_native "$bun_bin" "$omp_bin" "$mirror"; then
      printf '%s\n' "$startup_error" >&2
      fail "oh-my-pi 原生模块补装失败，请检查网络、CPU 架构与系统库。"
    fi
  fi
  [ -n "$omp_version" ] || fail "oh-my-pi 没有返回版本号"
  echo "==> oh-my-pi $omp_version ($omp_bin)"
  command -v jq >/dev/null 2>&1 || { (apt-get install -y -qq jq || yum install -y jq || apk add --no-cache jq) >/dev/null 2>&1 || true; }
  echo "==> 完成"
}

main "$@"

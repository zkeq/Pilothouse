package app

import (
	"bufio"
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

//go:embed all:webui
var webFS embed.FS

const ompInstallScript = `set -e
export PATH="$HOME/.bun/bin:$HOME/.local/bin:/usr/local/bin:$PATH"
need_unzip() { command -v unzip >/dev/null 2>&1 || { (apt-get update -qq && apt-get install -y -qq unzip) || yum install -y unzip || dnf install -y unzip || apk add --no-cache unzip; }; }
if [ "$MIRROR" = "1" ]; then
  export BUN_CONFIG_REGISTRY=https://registry.npmmirror.com
  export NPM_CONFIG_REGISTRY=https://registry.npmmirror.com
  echo "使用国内镜像 registry.npmmirror.com"
fi
if ! command -v bun >/dev/null 2>&1; then
  echo "==> 安装 bun"
  if [ "$MIRROR" = "1" ] && command -v npm >/dev/null 2>&1; then
    npm install -g bun
  else
    need_unzip
    curl -fsSL https://bun.sh/install | bash
    export PATH="$HOME/.bun/bin:$PATH"
  fi
fi
echo "==> bun $(bun --version)"
echo "==> 安装 oh-my-pi (@oh-my-pi/pi-coding-agent)"
bun install -g @oh-my-pi/pi-coding-agent
OMP="$(command -v omp || echo $HOME/.bun/bin/omp)"
echo "==> $OMP"
"$OMP" --version || true
command -v jq >/dev/null 2>&1 || { (apt-get install -y -qq jq || yum install -y jq || apk add --no-cache jq) >/dev/null 2>&1 || true; }
echo "==> 完成"
`

// InstallOmp runs the installer synchronously, streaming output to w.
func InstallOmp(ctx context.Context, mirror bool, w io.Writer) error {
	cmd := exec.CommandContext(ctx, "/bin/bash", "-c", ompInstallScript)
	env := agentEnv()
	if mirror {
		env = append(env, "MIRROR=1")
	}
	cmd.Env = env
	cmd.Stdout = w
	cmd.Stderr = w
	return cmd.Run()
}

// StartInstallOmp runs the installer in the background (UI-triggered).
func StartInstallOmp(mirror bool) error {
	installer.Lock()
	if installer.running {
		installer.Unlock()
		return errors.New("安装正在进行中")
	}
	installer.running = true
	installer.err = ""
	installer.log = limitedBuffer{max: 64 * 1024}
	installer.Unlock()
	go func() {
		pr, pw := io.Pipe()
		go func() {
			sc := bufio.NewScanner(pr)
			for sc.Scan() {
				installer.Lock()
				_, _ = installer.log.Write([]byte(sc.Text() + "\n"))
				installer.Unlock()
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
		defer cancel()
		err := InstallOmp(ctx, mirror, pw)
		_ = pw.Close()
		installer.Lock()
		installer.running = false
		if err != nil {
			installer.err = err.Error()
		}
		installer.Unlock()
	}()
	return nil
}

// DefaultDataDir picks /var/lib/pilothouse for root, ~/.pilothouse otherwise.
func DefaultDataDir() string {
	if v := os.Getenv("PILOTHOUSE_DATA"); v != "" {
		return v
	}
	if os.Geteuid() == 0 {
		return "/var/lib/pilothouse"
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".pilothouse")
}

// DetectPublicIP asks a few echo services (China-reachable first).
func DetectPublicIP() string {
	client := &http.Client{Timeout: 4 * time.Second}
	for _, u := range []string{"https://4.ipw.cn", "https://api.ipify.org", "https://ifconfig.me/ip", "https://ip.3322.net"} {
		resp, err := client.Get(u)
		if err != nil {
			continue
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 64))
		resp.Body.Close()
		ip := strings.TrimSpace(string(b))
		if net.ParseIP(ip) != nil {
			return ip
		}
	}
	// fall back to the outbound interface address
	conn, err := net.Dial("udp", "223.5.5.5:53")
	if err == nil {
		defer conn.Close()
		return conn.LocalAddr().(*net.UDPAddr).IP.String()
	}
	return "127.0.0.1"
}

// SslipHost maps an IPv4 to a hostname that resolves back to it (for free TLS).
func SslipHost(ip string) string {
	return strings.ReplaceAll(ip, ".", "-") + ".sslip.io"
}

// ConnectionCode packs URL + token so the client can paste one string.
func ConnectionCode(url, token, name string) string {
	b, _ := json.Marshal(map[string]string{"u": url, "t": token, "n": name})
	return "ph1:" + base64.RawURLEncoding.EncodeToString(b)
}

func PrintConnectionInfo(w io.Writer, url, token, name string) {
	fmt.Fprintln(w, "")
	fmt.Fprintln(w, "  ┌─ Pilothouse 已就绪 ───────────────────────────────────────")
	fmt.Fprintf(w, "  │ 地址   %s\n", url)
	fmt.Fprintf(w, "  │ 密钥   %s\n", token)
	fmt.Fprintln(w, "  │")
	fmt.Fprintln(w, "  │ 在网页端 / 客户端「连接服务器」中粘贴下面的连接码：")
	fmt.Fprintf(w, "  │ %s\n", ConnectionCode(url, token, name))
	fmt.Fprintln(w, "  └────────────────────────────────────────────────────────────")
	fmt.Fprintln(w, "")
	if strings.HasPrefix(url, "http://") {
		fmt.Fprintln(w, "  提示：HTTPS 网页无法直接连接 http:// 地址（浏览器混合内容限制）。")
		fmt.Fprintln(w, "  可以直接打开上面的地址使用内置网页端，或用 --sslip / --domain 启用 HTTPS。")
		fmt.Fprintln(w, "")
	}
}

const systemdUnit = `[Unit]
Description=Pilothouse AI ops server
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=%s serve %s
Restart=always
RestartSec=3
Environment=HOME=%s
Environment=PILOTHOUSE_DATA=%s
WorkingDirectory=%s
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
`

// InstallService writes and starts a systemd unit.
func InstallService(serveArgs []string, dataDir string) error {
	if _, err := exec.LookPath("systemctl"); err != nil {
		return errors.New("系统没有 systemd，请用 nohup pilothouse serve 或容器方式运行")
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	exe, _ = filepath.EvalSymlinks(exe)
	home, _ := os.UserHomeDir()
	unit := fmt.Sprintf(systemdUnit, exe, strings.Join(serveArgs, " "), home, dataDir, dataDir)
	if err := os.WriteFile("/etc/systemd/system/pilothouse.service", []byte(unit), 0o644); err != nil {
		return err
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", "pilothouse"}, {"restart", "pilothouse"}} {
		if out, err := exec.Command("systemctl", args...).CombinedOutput(); err != nil {
			return fmt.Errorf("systemctl %s: %v %s", strings.Join(args, " "), err, out)
		}
	}
	return nil
}

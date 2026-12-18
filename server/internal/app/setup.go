package app

import (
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

//go:embed install-agent.sh
var ompInstallScript string

// InstallOmp runs the same script as the standalone repair command.
func InstallOmp(ctx context.Context, mirror bool, w io.Writer) error {
	args := []string{"-c", ompInstallScript, "install-agent.sh"}
	if mirror {
		args = append(args, "--mirror")
	}
	cmd := exec.CommandContext(ctx, "/bin/bash", args...)
	cmd.Env = agentEnv()
	cmd.Stdout, cmd.Stderr = w, w
	return cmd.Run()
}

type installOutput struct{}

func (installOutput) Write(p []byte) (int, error) {
	installer.Lock()
	defer installer.Unlock()
	return installer.log.Write(p)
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
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
		defer cancel()
		err := InstallOmp(ctx, mirror, installOutput{})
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

func (s *Store) PrintConnectionInfo(w io.Writer, url, name string) {
	token := s.Token()
	fmt.Fprintln(w, "")
	if link, err := s.loginLink(url); err == nil {
		fmt.Fprintln(w, "  一键进入看板（仅限本人使用，10 分钟内有效，仅可使用一次）")
		fmt.Fprintln(w, " ", link)
		fmt.Fprintln(w, "  登录有效期 7 天。需要新链接时运行 pilothouse info。")
		fmt.Fprintln(w, "")
	} else {
		fmt.Fprintln(w, "  无法创建直达链接，请使用连接码。", err)
	}
	fmt.Fprintln(w, "  ┌─ Pilothouse 连接信息 ───────────────────────────────────────")
	fmt.Fprintf(w, "  │ 地址   %s\n", url)
	fmt.Fprintf(w, "  │ 密钥   %s\n", token)
	fmt.Fprintln(w, "  │")
	fmt.Fprintln(w, "  │ 在网页端 / 客户端「连接服务器」中粘贴下面的连接码：")
	fmt.Fprintf(w, "  │ %s\n", ConnectionCode(url, token, name))
	fmt.Fprintln(w, "  └────────────────────────────────────────────────────────────")
	fmt.Fprintln(w, "")
	if strings.HasPrefix(url, "http://") {
		fmt.Fprintln(w, "  HTTP 传输未加密，仅限可信网络或 VPN 使用。公网请启用 HTTPS。")
		fmt.Fprintln(w, "")
	}
}

const systemdUnit = `[Unit]
Description=Pilothouse AI ops server
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=notify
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

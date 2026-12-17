package app

import (
	"context"
	_ "embed"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed upgrade.sh
var upgradeScript string

const installPath = "/usr/local/bin/pilothouse"
const releaseURL = "https://server-management-cli.netlify.app/releases/VERSION"

var validRelease = regexp.MustCompile(`^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}-[0-9]{12}$`)

func Upgrade(target string) error {
	if target != "" && !validRelease.MatchString(target) {
		return errors.New("目标版本无效")
	}
	cmd := exec.Command("/bin/bash", "-c", strings.ReplaceAll(upgradeScript, "\r\n", "\n"), "upgrade.sh", target)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	return cmd.Run()
}

func newerRelease(latest, current string) bool {
	if !validRelease.MatchString(latest) || !validRelease.MatchString(current) {
		return false
	}
	parts := func(s string) []string { return strings.Split(strings.Replace(s, "-", ".", 1), ".") }
	x, y := parts(latest), parts(current)
	for i := range x {
		a, _ := strconv.ParseInt(x[i], 10, 64)
		b, _ := strconv.ParseInt(y[i], 10, 64)
		if a != b {
			return a > b
		}
	}
	return false
}

func latestRelease(ctx context.Context) (string, error) {
	c := http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, releaseURL, nil)
	req.Header.Set("Cache-Control", "no-cache")
	resp, err := c.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 128))
	version := strings.TrimSpace(string(data))
	if err != nil || resp.StatusCode != 200 || !validRelease.MatchString(version) {
		return "", errors.New("无效的发布版本")
	}
	return version, nil
}

type updateState struct {
	Current   string `json:"current"`
	Latest    string `json:"latest,omitempty"`
	Available bool   `json:"available"`
	Phase     string `json:"phase"`
	Message   string `json:"message,omitempty"`
	Target    string `json:"target,omitempty"`
	Reason    string `json:"reason,omitempty"`
}

func (s updateState) running() bool {
	switch s.Phase {
	case "starting", "checking", "downloading", "verifying", "restarting":
		return true
	}
	return false
}

type updater struct {
	mu      sync.Mutex
	started time.Time
	target  string
}

func (u *updater) status(current string) updateState {
	s := updateState{Current: current, Phase: "idle"}
	info, err := os.Stat(installPath)
	self, err2 := os.Stat("/proc/self/exe")
	_, err3 := exec.LookPath("systemd-run")
	_, err4 := os.Stat("/run/systemd/system")
	if runtime.GOOS != "linux" || os.Geteuid() != 0 || err != nil || err2 != nil || err3 != nil || err4 != nil || !os.SameFile(info, self) || !validRelease.MatchString(current) {
		s.Reason = "一键升级适用于通过官方安装脚本部署的 Linux systemd 服务。"
	}
	data, _ := os.ReadFile("/run/pilothouse-upgrade/status")
	fields := strings.SplitN(strings.TrimSpace(string(data)), "\t", 4)
	if len(fields) == 4 {
		at, _ := strconv.ParseInt(fields[2], 10, 64)
		if at >= u.started.Unix() && time.Since(time.Unix(at, 0)) < 15*time.Minute {
			s.Phase, s.Target, s.Message = fields[0], fields[1], fields[3]
			return s
		}
	}
	if time.Since(u.started) < 15*time.Second {
		s.Phase = "starting"
		s.Target = u.target
		s.Message = "正在启动升级任务"
	}
	return s
}

func (a *App) update(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	u := &a.updater
	start := r.Method == "POST"
	var in struct {
		Version string `json:"version"`
	}
	if start {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			return nil, apiError{401, "请使用客户端登录"}
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if !newerRelease(in.Version, a.Version) {
			return nil, badRequest("请选择比当前版本新的正式版本")
		}
	}
	u.mu.Lock()
	s := u.status(a.Version)
	u.mu.Unlock()
	if s.running() || s.Reason != "" {
		if start {
			return nil, apiError{409, orDefault(s.Reason, "有升级任务正在执行")}
		}
		return s, nil
	}
	if !start && r.URL.Query().Get("check") != "1" {
		return s, nil
	}
	latest, err := latestRelease(r.Context())
	if err != nil {
		return nil, apiError{502, "检查更新失败，请确认服务器能连接 Netlify"}
	}
	s.Latest = latest
	s.Available = newerRelease(latest, a.Version)
	if !start {
		return s, nil
	}
	if in.Version != latest {
		return nil, apiError{409, "发布版本已变化，请重新检查"}
	}
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.status(a.Version).running() {
		return nil, apiError{409, "升级已开始"}
	}
	installer.Lock()
	installing := installer.running
	installer.Unlock()
	if installing {
		return nil, apiError{409, "请等待 Agent 安装完成"}
	}
	if err := a.Store.Flush(); err != nil {
		return nil, errors.New("无法保存当前配置，已取消升级")
	}
	// A transient unit survives the restart of pilothouse.service.
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "systemd-run", "--quiet", "--unit=pilothouse-upgrade-"+NewID("job"), installPath, "upgrade", latest)
	u.started = time.Now()
	if err := cmd.Run(); err != nil {
		u.started = time.Time{}
		return nil, errors.New("无法启动升级任务，请检查 systemd-run")
	}
	u.target = latest
	return u.status(a.Version), nil
}

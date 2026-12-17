package app

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// CollectResult is what one collector run produces.
type CollectResult struct {
	Status  string             `json:"status"`
	Message string             `json:"message"`
	Values  map[string]float64 `json:"values"`
	Data    any                `json:"data,omitempty"`
}

// Scheduler runs due collectors.
type Scheduler struct {
	app     *App
	mu      sync.Mutex
	running map[string]bool
	sem     chan struct{}
	prevNet map[string]netSample
}

type netSample struct {
	rx, tx float64
	at     time.Time
}

func NewScheduler(a *App) *Scheduler {
	return &Scheduler{app: a, running: map[string]bool{}, sem: make(chan struct{}, 8), prevNet: map[string]netSample{}}
}

func (s *Scheduler) Run(stop <-chan struct{}) {
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			s.tick()
		}
	}
}

func (s *Scheduler) tick() {
	now := time.Now()
	var due []string
	s.app.Store.Read(func(st *State) {
		for _, c := range st.Collectors {
			if !c.Enabled || c.Type == "push" {
				continue
			}
			iv := c.Interval
			if iv < 15 {
				iv = 15
			}
			if c.LastRun == nil || now.Sub(*c.LastRun) >= time.Duration(iv)*time.Second {
				due = append(due, c.ID)
			}
		}
	})
	for _, id := range due {
		s.mu.Lock()
		if s.running[id] {
			s.mu.Unlock()
			continue
		}
		s.running[id] = true
		s.mu.Unlock()
		go func(id string) {
			s.sem <- struct{}{}
			defer func() { <-s.sem }()
			defer func() {
				s.mu.Lock()
				delete(s.running, id)
				s.mu.Unlock()
			}()
			s.RunNow(context.Background(), id)
		}(id)
	}
}

// RunNow executes a collector immediately and records the result.
func (s *Scheduler) RunNow(ctx context.Context, id string) (CollectResult, error) {
	c, found := s.snapshot(id)
	if !found {
		return CollectResult{}, fmt.Errorf("collector %s not found", id)
	}
	return s.runSnapshot(ctx, c)
}
func (s *Scheduler) snapshot(id string) (Collector, bool) {
	var c Collector
	var found bool
	s.app.Store.Read(func(st *State) {
		if x := findCollector(st, id); x != nil {
			c = *x
			c.Config = copyMap(x.Config)
			found = true
		}
	})
	return c, found
}
func (s *Scheduler) runSnapshot(ctx context.Context, c Collector) (CollectResult, error) {
	id := c.ID
	start := time.Now()
	res := s.execute(ctx, c)
	if res.Status == "" {
		res.Status = StatusOK
	}
	dur := time.Since(start).Milliseconds()
	now := time.Now()
	for name, v := range res.Values {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			continue
		}
		s.app.Store.Metrics.Add(c.ProjectID, c.MetricPrefix+name, now, v)
	}
	var failCount, failAfter int
	_ = s.app.Store.Write(func(st *State) error {
		x := findCollector(st, id)
		if x == nil {
			return nil
		}
		x.LastRun = &now
		x.LastStatus = res.Status
		x.LastMessage = truncate(res.Message, 600)
		x.LastDuration = dur
		x.LastValues = res.Values
		x.LastData = res.Data
		if res.Status == StatusDown {
			x.FailCount++
		} else {
			x.FailCount = 0
		}
		failCount, failAfter = x.FailCount, x.FailAfter
		if failAfter <= 0 {
			failAfter = 2
		}
		if c.Type == "server" || c.Type == "docker" {
			if sv := findServer(st, c.Config["serverId"]); sv != nil && c.Type == "server" {
				if res.Status == StatusDown {
					sv.Status = StatusDown
					sv.LastError = x.LastMessage
				} else {
					sv.Status = res.Status
					sv.LastSeen = &now
					sv.LastError = ""
				}
			}
		}
		return nil
	})
	s.app.Hub().Publish("global", Event{Type: "collector", Data: map[string]any{
		"id": id, "projectId": c.ProjectID, "status": res.Status, "message": res.Message, "values": res.Values, "at": now,
	}})
	// alerting
	src := "collector:" + id
	if res.Status == StatusDown && failCount >= failAfter {
		s.app.Alerts.Fire(c.ProjectID, src, "critical", fmt.Sprintf("%s 异常", c.Name), res.Message)
	} else if res.Status != StatusDown {
		s.app.Alerts.Resolve(src)
	}
	s.app.Alerts.EvaluateRules(c.ProjectID, prefixValues(c.MetricPrefix, res.Values))
	return res, nil
}

func prefixValues(prefix string, v map[string]float64) map[string]float64 {
	out := make(map[string]float64, len(v))
	for k, x := range v {
		out[prefix+k] = x
	}
	return out
}

func copyMap(m map[string]string) map[string]string {
	out := make(map[string]string, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

func truncate(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n]) + "…"
}

func (s *Scheduler) execute(ctx context.Context, c Collector) CollectResult {
	timeout := 30 * time.Second
	if t, err := strconv.Atoi(c.Config["timeout"]); err == nil && t > 0 {
		timeout = time.Duration(t) * time.Second
	}
	switch c.Type {
	case "http":
		return collectHTTP(ctx, c.Config, timeout)
	case "server":
		return s.collectServer(ctx, c, timeout)
	case "docker":
		return s.collectDocker(ctx, c, timeout)
	case "command":
		res, err := RunLocal(ctx, c.Config["command"], timeout, nil)
		return parseCommandOutput(res, err)
	case "ssh_command":
		sv, ok := s.app.serverCopy(c.Config["serverId"])
		if !ok {
			return CollectResult{Status: StatusDown, Message: "未找到服务器 " + c.Config["serverId"]}
		}
		res, err := s.app.SSH.Run(ctx, sv, c.Config["command"], timeout)
		return parseCommandOutput(res, err)
	}
	return CollectResult{Status: StatusUnknown, Message: "未知采集类型 " + c.Type}
}

// HTTP probe ------------------------------------------------------------------

func collectHTTP(ctx context.Context, cfg map[string]string, timeout time.Duration) CollectResult {
	url := cfg["url"]
	if url == "" {
		return CollectResult{Status: StatusDown, Message: "未配置 url"}
	}
	method := cfg["method"]
	if method == "" {
		method = "GET"
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(cctx, method, url, nil)
	if err != nil {
		return CollectResult{Status: StatusDown, Message: err.Error()}
	}
	req.Header.Set("User-Agent", "Pilothouse-Probe/1.0")
	for k, v := range cfg {
		if strings.HasPrefix(k, "header.") {
			req.Header.Set(strings.TrimPrefix(k, "header."), v)
		}
	}
	client := &http.Client{Transport: &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: cfg["insecure"] == "true"},
		Proxy:           http.ProxyFromEnvironment,
	}}
	start := time.Now()
	resp, err := client.Do(req)
	latency := float64(time.Since(start).Milliseconds())
	if err != nil {
		return CollectResult{Status: StatusDown, Message: err.Error(), Values: map[string]float64{"up": 0}}
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	vals := map[string]float64{"up": 1, "latency_ms": latency, "status_code": float64(resp.StatusCode)}
	if resp.TLS != nil && len(resp.TLS.PeerCertificates) > 0 {
		vals["cert_days"] = math.Floor(time.Until(resp.TLS.PeerCertificates[0].NotAfter).Hours() / 24)
	}
	okStatus := resp.StatusCode < 400
	if exp := cfg["expectStatus"]; exp != "" {
		okStatus = false
		for _, part := range strings.Split(exp, ",") {
			if strings.TrimSpace(part) == strconv.Itoa(resp.StatusCode) {
				okStatus = true
			}
		}
	}
	if !okStatus {
		vals["up"] = 0
		return CollectResult{Status: StatusDown, Message: fmt.Sprintf("HTTP %d", resp.StatusCode), Values: vals}
	}
	if kw := cfg["keyword"]; kw != "" && !strings.Contains(string(body), kw) {
		vals["up"] = 0
		return CollectResult{Status: StatusDown, Message: "页面未包含关键字 " + kw, Values: vals}
	}
	status := StatusOK
	msg := fmt.Sprintf("HTTP %d · %.0fms", resp.StatusCode, latency)
	if slow, err := strconv.Atoi(cfg["slowMs"]); err == nil && slow > 0 && latency > float64(slow) {
		status = StatusWarn
		msg += " (偏慢)"
	}
	if d, ok := vals["cert_days"]; ok && d < 10 {
		status = StatusWarn
		msg += fmt.Sprintf(" · 证书 %d 天后过期", int(d))
	}
	return CollectResult{Status: status, Message: msg, Values: vals}
}

// Server health ----------------------------------------------------------------

const serverProbeScript = `export LC_ALL=C
echo "@@stat1"; head -1 /proc/stat
sleep 1
echo "@@stat2"; head -1 /proc/stat
echo "@@load"; cat /proc/loadavg
echo "@@nproc"; nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo
echo "@@mem"; grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo
echo "@@disk"; df -kP -x tmpfs -x devtmpfs -x overlay -x squashfs 2>/dev/null | tail -n +2
echo "@@net"; tail -n +3 /proc/net/dev
echo "@@uptime"; cat /proc/uptime
echo "@@docker"; (docker ps -q 2>/dev/null | wc -l) || echo -1
echo "@@end"`

func splitSections(out string) map[string][]string {
	sec := map[string][]string{}
	cur := ""
	sc := bufio.NewScanner(strings.NewReader(out))
	sc.Buffer(make([]byte, 1024*1024), 1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, "@@") {
			cur = strings.TrimPrefix(line, "@@")
			continue
		}
		if cur != "" && strings.TrimSpace(line) != "" {
			sec[cur] = append(sec[cur], line)
		}
	}
	return sec
}

func cpuTimes(line string) (idle, total float64) {
	f := strings.Fields(line)
	for i, x := range f[1:] {
		v, _ := strconv.ParseFloat(x, 64)
		total += v
		if i == 3 || i == 4 {
			idle += v
		}
	}
	return
}

func (s *Scheduler) collectServer(ctx context.Context, c Collector, timeout time.Duration) CollectResult {
	sv, ok := s.app.serverCopy(c.Config["serverId"])
	if !ok {
		return CollectResult{Status: StatusDown, Message: "未找到服务器 " + c.Config["serverId"]}
	}
	res, err := s.app.SSH.Run(ctx, sv, serverProbeScript, timeout)
	if err != nil {
		return CollectResult{Status: StatusDown, Message: "连接失败: " + err.Error(), Values: map[string]float64{"up": 0}}
	}
	sec := splitSections(res.Stdout)
	vals := map[string]float64{"up": 1}
	if len(sec["stat1"]) > 0 && len(sec["stat2"]) > 0 {
		i1, t1 := cpuTimes(sec["stat1"][0])
		i2, t2 := cpuTimes(sec["stat2"][0])
		if t2 > t1 {
			vals["cpu_pct"] = round1(100 * (1 - (i2-i1)/(t2-t1)))
		}
	}
	if len(sec["load"]) > 0 {
		f := strings.Fields(sec["load"][0])
		if len(f) >= 3 {
			vals["load1"], _ = strconv.ParseFloat(f[0], 64)
			vals["load5"], _ = strconv.ParseFloat(f[1], 64)
		}
	}
	if len(sec["nproc"]) > 0 {
		vals["cpus"], _ = strconv.ParseFloat(strings.TrimSpace(sec["nproc"][0]), 64)
	}
	mem := map[string]float64{}
	for _, l := range sec["mem"] {
		f := strings.Fields(l)
		if len(f) >= 2 {
			v, _ := strconv.ParseFloat(f[1], 64)
			mem[strings.TrimSuffix(f[0], ":")] = v
		}
	}
	if mem["MemTotal"] > 0 {
		used := mem["MemTotal"] - mem["MemAvailable"]
		vals["mem_total_mb"] = math.Round(mem["MemTotal"] / 1024)
		vals["mem_used_mb"] = math.Round(used / 1024)
		vals["mem_pct"] = round1(100 * used / mem["MemTotal"])
	}
	if mem["SwapTotal"] > 0 {
		vals["swap_pct"] = round1(100 * (mem["SwapTotal"] - mem["SwapFree"]) / mem["SwapTotal"])
	}
	// disks: root plus the fullest mount
	type disk struct {
		mount       string
		total, used float64
	}
	var disks []disk
	for _, l := range sec["disk"] {
		f := strings.Fields(l)
		if len(f) < 6 {
			continue
		}
		total, _ := strconv.ParseFloat(f[1], 64)
		used, _ := strconv.ParseFloat(f[2], 64)
		if total < 512*1024 { // ignore tiny mounts (< 512MB)
			continue
		}
		disks = append(disks, disk{mount: f[5], total: total, used: used})
	}
	diskRows := []map[string]any{}
	var worst float64
	for _, d := range disks {
		pct := 100 * d.used / d.total
		diskRows = append(diskRows, map[string]any{"mount": d.mount, "totalGb": round1(d.total / 1048576), "usedGb": round1(d.used / 1048576), "pct": round1(pct)})
		if d.mount == "/" {
			vals["disk_pct"] = round1(pct)
			vals["disk_total_gb"] = round1(d.total / 1048576)
			vals["disk_free_gb"] = round1((d.total - d.used) / 1048576)
		}
		if pct > worst {
			worst = pct
		}
	}
	if len(disks) > 0 {
		vals["disk_max_pct"] = round1(worst)
		if _, ok := vals["disk_pct"]; !ok {
			d := disks[0]
			vals["disk_pct"] = round1(100 * d.used / d.total)
			vals["disk_total_gb"] = round1(d.total / 1048576)
			vals["disk_free_gb"] = round1((d.total - d.used) / 1048576)
		}
	}
	// network: sum of non-loopback interfaces, rate from previous sample
	var rx, tx float64
	for _, l := range sec["net"] {
		parts := strings.SplitN(l, ":", 2)
		if len(parts) != 2 {
			continue
		}
		iface := strings.TrimSpace(parts[0])
		if iface == "lo" || strings.HasPrefix(iface, "veth") || strings.HasPrefix(iface, "docker") || strings.HasPrefix(iface, "br-") {
			continue
		}
		f := strings.Fields(parts[1])
		if len(f) >= 9 {
			r, _ := strconv.ParseFloat(f[0], 64)
			t, _ := strconv.ParseFloat(f[8], 64)
			rx += r
			tx += t
		}
	}
	now := time.Now()
	s.mu.Lock()
	prev, had := s.prevNet[c.ID]
	s.prevNet[c.ID] = netSample{rx: rx, tx: tx, at: now}
	s.mu.Unlock()
	if had {
		dt := now.Sub(prev.at).Seconds()
		if dt > 0 && rx >= prev.rx && tx >= prev.tx {
			vals["net_rx_kbps"] = round1((rx - prev.rx) * 8 / 1000 / dt)
			vals["net_tx_kbps"] = round1((tx - prev.tx) * 8 / 1000 / dt)
			vals["net_rx_mb"] = round1((rx - prev.rx) / 1048576)
			vals["net_tx_mb"] = round1((tx - prev.tx) / 1048576)
		}
	}
	if len(sec["uptime"]) > 0 {
		f := strings.Fields(sec["uptime"][0])
		if len(f) > 0 {
			up, _ := strconv.ParseFloat(f[0], 64)
			vals["uptime_h"] = round1(up / 3600)
		}
	}
	if len(sec["docker"]) > 0 {
		if n, err := strconv.ParseFloat(strings.TrimSpace(sec["docker"][0]), 64); err == nil && n >= 0 {
			vals["containers_running"] = n
		}
	}
	// days until the root disk is full, from the last 3 days of free space
	if free, ok := vals["disk_free_gb"]; ok {
		if days, ok := s.daysUntilFull(c.ProjectID, c.MetricPrefix+"disk_free_gb", free); ok {
			vals["disk_days_left"] = days
		}
	}
	status := StatusOK
	var notes []string
	if vals["disk_max_pct"] >= 90 || vals["mem_pct"] >= 95 {
		status = StatusWarn
	}
	if vals["disk_max_pct"] >= 85 {
		notes = append(notes, fmt.Sprintf("磁盘 %.0f%%，建议扩容", vals["disk_max_pct"]))
		status = StatusWarn
	}
	if d, ok := vals["disk_days_left"]; ok && d < 14 {
		notes = append(notes, fmt.Sprintf("按当前增速约 %.0f 天写满", d))
		status = StatusWarn
	}
	if vals["mem_pct"] >= 90 {
		notes = append(notes, fmt.Sprintf("内存 %.0f%%", vals["mem_pct"]))
	}
	msg := fmt.Sprintf("CPU %.0f%% · 内存 %.0f%% · 磁盘 %.0f%%", vals["cpu_pct"], vals["mem_pct"], vals["disk_pct"])
	if len(notes) > 0 {
		msg += " · " + strings.Join(notes, "；")
	}
	return CollectResult{Status: status, Message: msg, Values: vals, Data: map[string]any{"disks": diskRows}}
}

func (s *Scheduler) daysUntilFull(projectID, metric string, freeNow float64) (float64, bool) {
	pts := s.app.Store.Metrics.Query(projectID, metric, time.Now().Add(-72*time.Hour), 0)
	if len(pts) < 12 {
		return 0, false
	}
	// least-squares slope in GB per day
	var sx, sy, sxx, sxy float64
	n := float64(len(pts))
	t0 := float64(pts[0].T)
	for _, p := range pts {
		x := (float64(p.T) - t0) / 86400
		sx += x
		sy += p.V
		sxx += x * x
		sxy += x * p.V
	}
	den := n*sxx - sx*sx
	if den == 0 {
		return 0, false
	}
	slope := (n*sxy - sx*sy) / den
	if slope >= -0.01 { // not shrinking meaningfully
		return 0, false
	}
	return round1(freeNow / -slope), true
}

func round1(v float64) float64 { return math.Round(v*10) / 10 }

// Docker container -------------------------------------------------------------

var sizeRe = regexp.MustCompile(`([\d.]+)\s*([kKMGT]?i?B)`)

var sizeUnits = map[string]float64{
	"B": 1, "KB": 1e3, "KIB": 1024, "MB": 1e6, "MIB": 1048576,
	"GB": 1e9, "GIB": 1073741824, "TB": 1e12, "TIB": 1099511627776,
}

// parseSize converts docker's "12.3MiB" / "1.2kB" notation to bytes.
func parseSize(s string) float64 {
	m := sizeRe.FindStringSubmatch(s)
	if m == nil {
		return 0
	}
	v, _ := strconv.ParseFloat(m[1], 64)
	if mul, ok := sizeUnits[strings.ToUpper(m[2])]; ok {
		return v * mul
	}
	return v
}

func (s *Scheduler) collectDocker(ctx context.Context, c Collector, timeout time.Duration) CollectResult {
	sv, ok := s.app.serverCopy(c.Config["serverId"])
	if !ok {
		return CollectResult{Status: StatusDown, Message: "未找到服务器 " + c.Config["serverId"]}
	}
	name := c.Config["container"]
	if name == "" {
		return CollectResult{Status: StatusDown, Message: "未配置容器名"}
	}
	q := shellQuote(name)
	script := "docker inspect -f '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{.State.StartedAt}}' " + q +
		" && docker stats --no-stream --format '{{json .}}' " + q
	res, err := s.app.SSH.Run(ctx, sv, script, timeout)
	if err != nil {
		return CollectResult{Status: StatusDown, Message: "连接失败: " + err.Error(), Values: map[string]float64{"up": 0}}
	}
	lines := strings.Split(strings.TrimSpace(res.Stdout), "\n")
	if res.ExitCode != 0 || len(lines) == 0 || lines[0] == "" {
		msg := strings.TrimSpace(res.Stderr)
		if msg == "" {
			msg = "容器不存在"
		}
		return CollectResult{Status: StatusDown, Message: msg, Values: map[string]float64{"up": 0}}
	}
	parts := strings.Split(lines[0], "|")
	state := parts[0]
	health := ""
	if len(parts) > 1 {
		health = parts[1]
	}
	vals := map[string]float64{"up": 0}
	if state == "running" {
		vals["up"] = 1
	}
	if len(parts) > 2 {
		vals["restarts"], _ = strconv.ParseFloat(parts[2], 64)
	}
	if len(parts) > 3 {
		if t, err := time.Parse(time.RFC3339Nano, parts[3]); err == nil && state == "running" {
			vals["uptime_h"] = round1(time.Since(t).Hours())
		}
	}
	if len(lines) > 1 {
		var st map[string]string
		if json.Unmarshal([]byte(lines[1]), &st) == nil {
			vals["cpu_pct"] = parsePct(st["CPUPerc"])
			vals["mem_pct"] = parsePct(st["MemPerc"])
			if mu := strings.Split(st["MemUsage"], "/"); len(mu) == 2 {
				vals["mem_mb"] = round1(parseSize(mu[0]) / 1048576)
			}
			if ni := strings.Split(st["NetIO"], "/"); len(ni) == 2 {
				vals["net_rx_mb_total"] = round1(parseSize(ni[0]) / 1e6)
				vals["net_tx_mb_total"] = round1(parseSize(ni[1]) / 1e6)
			}
			if pid, err := strconv.ParseFloat(st["PIDs"], 64); err == nil {
				vals["pids"] = pid
			}
		}
	}
	status := StatusOK
	if state != "running" {
		status = StatusDown
	} else if health == "unhealthy" {
		status = StatusDown
	} else if health == "starting" || vals["mem_pct"] > 90 {
		status = StatusWarn
	}
	msg := "容器 " + state
	if health != "" {
		msg += " (" + health + ")"
	}
	if state == "running" {
		msg += fmt.Sprintf(" · CPU %.1f%% · 内存 %.0fMB", vals["cpu_pct"], vals["mem_mb"])
	}
	return CollectResult{Status: status, Message: msg, Values: vals}
}

func parsePct(s string) float64 {
	v, _ := strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(s), "%"), 64)
	return round1(v)
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

// Command output --------------------------------------------------------------

// parseCommandOutput accepts either a bare number or JSON:
//
//	{"status":"ok","message":"...","metrics":{"visits_24h":1234},"data":[...]}
func parseCommandOutput(res ExecResult, err error) CollectResult {
	if err != nil {
		return CollectResult{Status: StatusDown, Message: err.Error() + " " + truncate(res.Stderr, 300)}
	}
	out := strings.TrimSpace(res.Stdout)
	if res.ExitCode != 0 {
		msg := strings.TrimSpace(res.Stderr)
		if msg == "" {
			msg = out
		}
		return CollectResult{Status: StatusDown, Message: fmt.Sprintf("退出码 %d: %s", res.ExitCode, truncate(msg, 400))}
	}
	if v, err := strconv.ParseFloat(out, 64); err == nil {
		return CollectResult{Status: StatusOK, Message: out, Values: map[string]float64{"value": v}}
	}
	// take the last JSON object in the output (CLIs often print banners first)
	if i := strings.Index(out, "{"); i >= 0 {
		var payload struct {
			Status  string         `json:"status"`
			Message string         `json:"message"`
			Metrics map[string]any `json:"metrics"`
			Data    any            `json:"data"`
		}
		if json.Unmarshal([]byte(out[i:]), &payload) == nil {
			vals := map[string]float64{}
			for k, v := range payload.Metrics {
				switch x := v.(type) {
				case float64:
					vals[k] = x
				case bool:
					if x {
						vals[k] = 1
					} else {
						vals[k] = 0
					}
				case string:
					if f, err := strconv.ParseFloat(x, 64); err == nil {
						vals[k] = f
					}
				}
			}
			st := payload.Status
			switch st {
			case "", "success", "healthy":
				st = StatusOK
			case "error", "fail", "failed", "critical":
				st = StatusDown
			case "warning":
				st = StatusWarn
			}
			msg := payload.Message
			if msg == "" {
				msg = fmt.Sprintf("%d 个指标", len(vals))
			}
			return CollectResult{Status: st, Message: msg, Values: vals, Data: payload.Data}
		}
	}
	return CollectResult{Status: StatusWarn, Message: "输出不是数字或 JSON: " + truncate(out, 200)}
}

func init() { log.SetFlags(log.LstdFlags | log.Lmsgprefix) }

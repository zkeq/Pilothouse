package app

import (
	"net/http"
	"time"
)

// Logs are stored separately so overview and project responses stay small.
type ProbeLog struct {
	At       time.Time `json:"at"`
	Status   string    `json:"status"`
	Message  string    `json:"message"`
	Duration int64     `json:"durationMs"`
}

func recordProbe(s *State, c *Collector) {
	if (c.Type != "server" && c.Type != "docker") || c.LastRun == nil {
		return
	}
	if s.ProbeLogs == nil {
		s.ProbeLogs = make(map[string][]ProbeLog)
	}
	rows := s.ProbeLogs[c.ID]
	rows = append(rows, ProbeLog{*c.LastRun, c.LastStatus, c.LastMessage, c.LastDuration})
	if len(rows) > 96 {
		rows = rows[len(rows)-96:]
	}
	s.ProbeLogs[c.ID] = rows
}

func (a *App) monitorHistory(_ http.ResponseWriter, r *http.Request) (any, error) {
	return a.readMonitorHistory(r.PathValue("id"), r.URL.Query().Get("range"), 240, 96)
}
func (a *App) readMonitorHistory(id, period string, points, logLimit int) (any, error) {
	since := time.Now().Add(-rangeDur(period))
	var c Collector
	var host, project string
	logs := []ProbeLog{}
	a.Store.Read(func(s *State) {
		x := findCollector(s, id)
		if x == nil || (x.Type != "docker" && x.Type != "server") {
			return
		}
		c = *x
		if p := findProject(s, x.ProjectID); p != nil {
			project = p.Name
		}
		if sv := findServer(s, x.Config["serverId"]); sv != nil {
			host = sv.Name
		}
		records := s.ProbeLogs[x.ID]
		for i := len(records) - 1; i >= 0 && len(logs) < logLimit; i-- {
			if records[i].At.Before(since) {
				break
			}
			logs = append(logs, records[i])
		}
		if len(logs) == 0 && x.LastRun != nil && !x.LastRun.Before(since) {
			logs = append(logs, ProbeLog{*x.LastRun, x.LastStatus, x.LastMessage, x.LastDuration})
		}
	})
	if c.ID == "" {
		return nil, notFound("监控记录不存在")
	}
	names := []string{"cpu_pct", "mem_pct"}
	if c.Type == "server" {
		names = append(names, "mem_used_mb", "disk_pct", "net_rx_kbps", "net_tx_kbps")
	} else {
		names = append(names, "mem_mb", "net_rx_mb_total", "net_tx_mb_total")
	}
	series := map[string][]Point{}
	for _, key := range names {
		metric := key
		if key == "disk_pct" {
			metric = "disk_all_pct"
		} // Earlier disk_pct samples covered only the root filesystem.
		series[key] = nonNilPts(a.Store.Metrics.Query(c.ProjectID, c.MetricPrefix+metric, since, points))
	}
	return map[string]any{"activeHealth": monitorHealth(&c), "projectId": c.ProjectID, "metricPrefix": c.MetricPrefix, "id": c.ID, "name": c.Name, "project": project, "host": host, "container": c.Config["container"], "type": c.Type, "logs": logs, "series": series, "lastRun": c.LastRun, "lastValues": c.LastValues, "lastData": c.LastData, "status": c.LastStatus, "interval": c.Interval}, nil
}

// Use the same sample and thresholds as the dashboard. Logs retain past
// verdicts, including those made before aggregate storage was measured.
func monitorHealth(c *Collector) map[string]any {
	h := map[string]any{"collectorId": c.ID, "name": c.Name, "lastRun": c.LastRun, "enabled": c.Enabled}
	if !c.Enabled {
		h["status"] = "disabled"
		return h
	}
	h["status"] = orDefault(c.LastStatus, StatusUnknown)
	h["message"] = c.LastMessage
	if c.Type != "server" {
		return h
	}
	h["serverId"] = c.Config["serverId"]
	h["storagePolicy"] = "仅整机已用容量之和 / 总容量之和参与默认存储告警。分盘为位置明细，历史日志不是当前状态。"
	v := c.LastValues
	if mem, ok := v["mem_pct"]; ok {
		h["memory"] = map[string]any{"pct": mem, "warnAtPct": memoryWarnPct, "warning": mem >= memoryWarnPct}
	}
	// Old disk_pct alone could be root-only. Never treat it as the total.
	if pct, ok := v["disk_all_pct"]; ok {
		h["storage"] = map[string]any{"pct": pct, "usedGb": v["disk_used_gb"], "totalGb": v["disk_total_gb"], "warnAtPct": storageWarnPct, "warning": pct >= storageWarnPct}
		if data, ok := c.LastData.(map[string]any); ok {
			h["diskDetails"] = data["disks"]
		}
	} else {
		h["storage"] = map[string]any{"status": StatusUnknown, "message": "本次无整机样本，不按根盘推断"}
	}
	return h
}

func projectHealth(s *State, sum ProjectSummary) map[string]any {
	hosts := []map[string]any{}
	firing := []map[string]any{}
	for _, c := range s.Collectors {
		if c.ProjectID == sum.Project.ID && c.Enabled && c.Type == "server" {
			hosts = append(hosts, monitorHealth(c))
		}
	}
	for _, al := range s.Alerts {
		if al.ProjectID == sum.Project.ID && al.Status == "firing" {
			firing = append(firing, map[string]any{"id": al.ID, "source": al.Source, "title": al.Title, "severity": al.Severity, "updatedAt": al.UpdatedAt})
		}
	}
	return map[string]any{"status": sum.Status, "openAlerts": sum.OpenAlerts, "firingAlerts": firing, "enabledCollectors": len(sum.Collectors), "servers": hosts}
}

// Server-only aliases keep older root-only samples out of aggregate queries.
func (a *App) agentStorageMetrics(pid string) map[string]string {
	metrics := map[string]string{}
	a.Store.Read(func(s *State) {
		for _, c := range s.Collectors {
			if c.ProjectID != pid || c.Type != "server" {
				continue
			}
			prefix := c.MetricPrefix
			metrics[prefix+"disk_pct"] = prefix + "disk_all_pct"
			metrics[prefix+"disk_free_gb"] = prefix + "disk_all_free_gb"
			for _, name := range []string{"disk_root_pct", "disk_max_pct", "project_disk_max_pct"} {
				metrics[prefix+name] = ""
			}
		}
	})
	return metrics
}

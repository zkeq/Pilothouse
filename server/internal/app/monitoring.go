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
	return map[string]any{"projectId": c.ProjectID, "metricPrefix": c.MetricPrefix, "id": c.ID, "name": c.Name, "project": project, "host": host, "container": c.Config["container"], "type": c.Type, "logs": logs, "series": series, "lastRun": c.LastRun, "lastValues": c.LastValues, "lastData": c.LastData, "status": c.LastStatus, "interval": c.Interval}, nil
}

package app

import (
	"encoding/json"
	"strings"
	"time"
)

// Use explicit topology pairs when available. Otherwise only pair counters
// from the same project and collector namespace.
func (a *App) trafficGroups() map[string]topologyConfig {
	graphs := make(map[string]topologyConfig)
	a.Store.Read(func(s *State) {
		for _, p := range s.Projects {
			if w := graphWidget(s, p.ID); w != nil {
				var graph topologyConfig
				raw, _ := json.Marshal(w.Config["topology"])
				if json.Unmarshal(raw, &graph) == nil {
					graphs[p.ID] = graph
				}
			}
		}
	})
	return graphs
}

func trafficUnit(metric string) string {
	switch strings.TrimSuffix(strings.TrimSuffix(metric[strings.LastIndexByte(metric, '.')+1:], "_today"), "_total") {
	case "traffic_bytes":
		return "B"
	case "traffic_mb":
		return "MB"
	case "traffic_gb":
		return "GB"
	}
	return ""
}

// Build the default at read time so newly connected projects and later
// request samples appear without writing generated widgets into state.
func (a *App) defaultTrafficChart() *Widget {
	var projects []string
	a.Store.Read(func(s *State) {
		for _, p := range s.Projects {
			projects = append(projects, p.ID)
		}
	})
	graphs := a.trafficGroups()
	var series []any
	for _, pid := range projects {
		graph := graphs[pid]
		seen := map[string]bool{}
		add := func(metric, label, unit string) {
			if metric == "" || seen[metric] {
				return
			}
			factor := map[string]float64{"B": 1e-9, "KB": 1e-6, "MB": .001, "GB": 1, "TB": 1000}[strings.ToUpper(unit)]
			if factor == 0 {
				return
			}
			if _, ok := a.Store.Metrics.Last(pid, metric); !ok {
				return
			}
			seen[metric] = true
			counter := orDefault(usageCounter(metric, ""), "daily")
			series = append(series, map[string]any{"project": pid, "metric": metric, "label": label, "factor": factor, "counter": counter})
		}
		for _, g := range graph.Groups {
			if !g.Legacy {
				add(g.Traffic, g.Name, orDefault(trafficUnit(g.Traffic), graph.Unit))
			}
		}
		if len(seen) == 0 {
			for _, metric := range a.Store.Metrics.Names(pid) {
				add(metric, metric, trafficUnit(metric))
			}
		}
	}
	if len(series) == 0 {
		return nil
	}
	return &Widget{ID: "overview-traffic", Type: "chart", Title: "项目流量与请求数", Size: "xl",
		Config: map[string]any{"unit": "GB", "kind": "area", "range": "24h", "usageLayout": "projectOverlay", "series": series, "requestLines": true}}
}

func (a *App) addRequestLines(w *Widget, bars *usageBreakdown, since time.Time, display usageDisplay, data map[string]any) {
	cfg := w.Config
	view := aMap(cfg, "view")
	if cfgStr(cfg, "usageLayout") != "projectOverlay" || cfgStr(view, "code") != "" || cfgBool(view, "requestLines", false) {
		return
	}
	auto := len(bars.Sources) > 0
	for _, src := range bars.Sources {
		if trafficUnit(src.Metric) == "" {
			auto = false
			break
		}
	}
	if !cfgBool(cfg, "requestLines", auto) {
		return
	}
	graphs := a.trafficGroups()
	lines := []map[string]any{}
	seen := map[[2]string]bool{}
	for _, src := range bars.Sources {
		var metric string
		for _, g := range graphs[src.Project].Groups {
			if g.Traffic == src.Metric && g.Requests != "" {
				metric = g.Requests
				break
			}
		}
		if metric == "" {
			prefix := src.Metric[:strings.LastIndexByte(src.Metric, '.')+1]
			names := []string{"requests", "requests_today"}
			if usageCounter(src.Metric, "") == "total" {
				names = []string{"requests_total"}
			}
			for _, name := range names {
				if _, ok := a.Store.Metrics.Last(src.Project, prefix+name); ok {
					metric = prefix + name
					break
				}
			}
		}
		key := [2]string{src.Project, metric}
		if metric == "" || seen[key] {
			continue
		}
		if _, ok := a.Store.Metrics.Last(src.Project, metric); !ok {
			continue
		}
		seen[key] = true
		counter := orDefault(usageCounter(metric, ""), "daily")
		// Daily views use the same Beijing calendar days as the bars. Read
		// the daily counter directly so a missing midnight sample loses no requests.
		var line map[string]any
		if bars.Step == 86400 && display.mode == "interval" {
			raw, prev := a.Store.Metrics.history(src.Project, metric, since)
			days := usageBreakdown{From: bars.From, To: bars.To, Step: bars.Step}
			days.add(src.Project, metric, metric, counter, 1, prev, raw)
			points := []Point{}
			for i, v := range days.Sources[0].Values {
				if v != nil {
					points = append(points, Point{T: days.From + int64(i)*days.Step, V: *v})
				}
			}
			line = map[string]any{"project": src.Project, "metric": metric, "label": metric, "points": points}
		} else {
			line = a.plotSeries(src.Project, metric, since, nil, map[string]any{"counter": counter}, data, display, nil)
		}
		line["counter"] = counter
		lines = append(lines, line)
	}
	data["requestSeries"] = lines
}

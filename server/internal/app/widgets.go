package app

import (
	"math"
	"sort"
	"strings"
	"sync"
	"time"
)

func cfgStr(c map[string]any, k string) string {
	if v, ok := c[k].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

func cfgNum(c map[string]any, k string, def float64) float64 {
	switch v := c[k].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	}
	return def
}

func cfgBool(c map[string]any, k string, def bool) bool {
	if v, ok := c[k].(bool); ok {
		return v
	}
	return def
}

// metricRef splits "project:metric" references used on the overview board.
func metricRef(defaultProject string, cfg map[string]any, metric string) (string, string) {
	pid := cfgStr(cfg, "project")
	if pid == "" {
		pid = defaultProject
	}
	if i := strings.Index(metric, ":"); i > 0 && strings.HasPrefix(metric[:i], "prj_") {
		return metric[:i], metric[i+1:]
	}
	return pid, metric
}

func aggregate(pts []Point, agg string) (float64, bool) {
	if len(pts) == 0 {
		return 0, false
	}
	switch agg {
	case "sum":
		s := 0.0
		for _, p := range pts {
			s += p.V
		}
		return s, true
	case "avg":
		s := 0.0
		for _, p := range pts {
			s += p.V
		}
		return s / float64(len(pts)), true
	case "max":
		m := pts[0].V
		for _, p := range pts {
			m = math.Max(m, p.V)
		}
		return m, true
	case "min":
		m := pts[0].V
		for _, p := range pts {
			m = math.Min(m, p.V)
		}
		return m, true
	case "delta":
		return pts[len(pts)-1].V - pts[0].V, true
	}
	return pts[len(pts)-1].V, true
}

// currentPoint overlays the latest collector reading on current-value labels.
// The series, statistics and peaks always come from recorded history.
func (a *App) currentPoint(pid, metric string, since time.Time, history []Point) (Point, bool) {
	var latest Point
	found := len(history) > 0
	if found {
		latest = history[len(history)-1]
	}
	a.Store.Read(func(st *State) {
		for _, c := range st.Collectors {
			if c.ProjectID != pid || !c.Enabled || c.LastRun == nil || c.LastRun.Unix() < since.Unix() || c.LastRun.Unix() < latest.T {
				continue
			}
			key, matches := strings.CutPrefix(metric, c.MetricPrefix)
			if v, ok := c.LastValues[key]; matches && ok && !math.IsNaN(v) && !math.IsInf(v, 0) {
				latest, found = Point{T: c.LastRun.Unix(), V: v}, true
			}
		}
	})
	return latest, found
}

// ResolveWidget computes the data a widget needs to render.
func (a *App) ResolveWidget(w *Widget) map[string]any {
	return a.resolveWidget(w, "", time.Now())
}

func (a *App) resolveWidget(w *Widget, period string, now time.Time) map[string]any {
	data := a.widgetData(w, period, now)
	view := aMap(w.Config, "view")
	if inputs, ok := view["inputs"].([]any); ok && len(inputs) > 0 {
		cfg := map[string]any{"series": inputs, "range": w.Config["range"]}
		added := a.widgetData(&Widget{ProjectID: w.ProjectID, Type: "chart", Config: cfg}, period, now)
		data["inputs"] = added["series"]
		data["from"], data["to"] = added["from"], added["to"]
	}
	return data
}

func (a *App) widgetData(w *Widget, period string, now time.Time) map[string]any {
	cfg := w.Config
	if cfg == nil {
		cfg = map[string]any{}
	}
	rng := rangeDur(cfgStr(cfg, "range"))
	// A viewing window must never modify the saved widget (including its editor).
	if duration := metricRanges[period]; duration > 0 {
		switch w.Type {
		case "stat", "gauge", "chart", "custom", "ranking":
			rng = duration
		}
	}
	since := now.Add(-rng)
	data := map[string]any{}
	switch w.Type {
	case "stat", "gauge":
		if sources, _ := cfg["sources"].([]any); len(sources) > 0 {
			return a.sumSources(w.ProjectID, sources, cfg, now, since)
		}
		pid, metric := metricRef(w.ProjectID, cfg, cfgStr(cfg, "metric"))
		agg := cfgStr(cfg, "agg")
		if w.Type == "gauge" {
			agg = "last"
		}
		pts := a.Store.Metrics.Query(pid, metric, since, 0)
		if agg == "" || agg == "last" {
			if latest, ok := a.currentPoint(pid, metric, since, pts); ok {
				data["value"], data["at"] = latest.V, latest.T
			}
			if len(pts) > 1 {
				data["previous"] = pts[0].V
			}
		} else {
			if v, ok := aggregate(pts, agg); ok {
				data["value"] = v
				data["at"] = pts[len(pts)-1].T
			}
			prev := a.Store.Metrics.Query(pid, metric, since.Add(-rng), 0)
			var prevPts []Point
			for _, p := range prev {
				if p.T < since.Unix() {
					prevPts = append(prevPts, p)
				}
			}
			if v, ok := aggregate(prevPts, agg); ok {
				data["previous"] = v
			}
		}
		if w.Type == "stat" && cfgBool(cfg, "sparkline", true) {
			data["spark"] = a.usageDisplay().points(pts, usageCounter(metric, cfgStr(cfg, "counter")), 48)
		}
	case "chart":
		display := a.usageDisplay()
		var series []map[string]any
		if list, ok := cfg["series"].([]any); ok {
			var bars *usageBreakdown
			if w.ProjectID == "" && len(list) > 0 {
				bars = display.breakdown(since.Unix(), now.Unix())
			}
			for _, s := range list {
				sm, _ := s.(map[string]any)
				if sm == nil {
					if name, ok := s.(string); ok {
						sm = map[string]any{"metric": name}
					} else {
						continue
					}
				}
				pid, metric := metricRef(w.ProjectID, sm, cfgStr(sm, "metric"))
				if cfgStr(sm, "project") == "" {
					pid, metric = metricRef(w.ProjectID, cfg, cfgStr(sm, "metric"))
				}
				series = append(series, a.plotSeries(pid, metric, since, cfg, sm, data, display, bars))
			}
			if bars != nil && len(bars.Sources) == len(list) {
				data["breakdown"] = bars
				a.addRequestLines(w, bars, since, display, data)
			}
		} else if m := cfgStr(cfg, "metric"); m != "" {
			pid, metric := metricRef(w.ProjectID, cfg, m)
			var bars *usageBreakdown
			if w.ProjectID == "" {
				bars = display.breakdown(since.Unix(), now.Unix())
			}
			series = append(series, a.plotSeries(pid, metric, since, cfg, nil, data, display, bars))
			if bars != nil && len(bars.Sources) > 0 {
				data["breakdown"] = bars
			}
		}
		data["series"] = series
		data["from"] = since.Unix()
		data["to"] = now.Unix()
	case "resources":
		a.Store.Read(func(st *State) {
			rows := []map[string]string{}
			for _, r := range projectResources(st, w.ProjectID) {
				rows = append(rows, map[string]string{"id": r.ID, "name": r.Name, "kind": r.Kind, "serverId": r.ServerID, "upstream": r.Upstream})
			}
			data["resources"] = rows
			data["topology"] = cfg["topology"]
		})
	case "markdown":
		data["text"] = cfgStr(cfg, "text")
	case "status":
		ids := toStrings(cfg["collectors"])
		var items []map[string]any
		a.Store.Read(func(st *State) {
			for _, c := range st.Collectors {
				if (len(ids) > 0 && contains(ids, c.ID)) || (len(ids) == 0 && c.ProjectID == w.ProjectID && c.Enabled) {
					items = append(items, map[string]any{"id": c.ID, "label": c.Name, "type": c.Type, "status": orDefault(c.LastStatus, StatusUnknown), "message": c.LastMessage, "lastRun": c.LastRun, "values": c.LastValues})
				}
			}
		})
		data["items"] = items
	case "progress":
		if cfgStr(cfg, "metric") != "" {
			pid, metric := metricRef(w.ProjectID, cfg, cfgStr(cfg, "metric"))
			if p, ok := a.Store.Metrics.Last(pid, metric); ok {
				data["value"] = p.V
			}
			data["max"] = cfgNum(cfg, "max", 100)
			break
		}
		group := cfgStr(cfg, "group")
		counts := map[string]int{}
		var buckets [24]map[string]int
		a.Store.Read(func(st *State) {
			for _, t := range st.Tasks {
				if t.ProjectID != w.ProjectID || (group != "" && t.Group != group) || t.UpdatedAt.Before(since) {
					continue
				}
				counts[t.Status]++
				counts["total"]++
				if rng <= 24*time.Hour {
					h := int(now.Sub(t.UpdatedAt).Hours())
					if h >= 0 && h < 24 {
						if buckets[23-h] == nil {
							buckets[23-h] = map[string]int{}
						}
						buckets[23-h][t.Status]++
					}
				}
			}
		})
		data["counts"] = counts
		hourly := make([]map[string]int, 24)
		for i, b := range buckets {
			if b == nil {
				b = map[string]int{}
			}
			hourly[i] = b
		}
		data["hourly"] = hourly
		if expected := cfgNum(cfg, "expected", 0); expected > 0 {
			data["expected"] = expected
		}
	case "tasks":
		group := cfgStr(cfg, "group")
		limit := int(cfgNum(cfg, "limit", 20))
		onlyFailed := cfgBool(cfg, "onlyFailed", false)
		var list []Task
		a.Store.Read(func(st *State) {
			for _, t := range st.Tasks {
				if t.ProjectID == w.ProjectID && (group == "" || t.Group == group) && (!onlyFailed || t.Status == "failed") {
					list = append(list, *t)
				}
			}
		})
		sort.Slice(list, func(i, j int) bool { return list[i].UpdatedAt.After(list[j].UpdatedAt) })
		if len(list) > limit {
			list = list[:limit]
		}
		data["tasks"] = list
	case "ranking":
		return a.resolveRanking(w, since)
	case "table":
		cid := cfgStr(cfg, "collector_id")
		a.Store.Read(func(st *State) {
			if c := findCollector(st, cid); c != nil {
				data["rows"] = c.LastData
				data["at"] = c.LastRun
			}
		})
		if data["rows"] == nil {
			data["rows"] = cfg["rows"]
		}
	case "alerts":
		limit := int(cfgNum(cfg, "limit", 10))
		var list []Alert
		a.Store.Read(func(st *State) {
			for i := len(st.Alerts) - 1; i >= 0 && len(list) < limit; i-- {
				al := st.Alerts[i]
				if w.ProjectID == "" || al.ProjectID == w.ProjectID {
					list = append(list, *al)
				}
			}
		})
		data["alerts"] = list
	case "custom":
		pid := orDefault(cfgStr(cfg, "project"), w.ProjectID)
		latest := map[string]float64{}
		series := map[string][]Point{}
		for _, n := range a.Store.Metrics.Names(pid) {
			if p, ok := a.Store.Metrics.Last(pid, n); ok {
				latest[n] = p.V
			}
		}
		for _, n := range toStrings(cfg["series"]) {
			series[n] = nonNilPts(a.Store.Metrics.Query(pid, n, since, 120))
		}
		data["metrics"] = latest
		data["series"] = series
		if cid := cfgStr(cfg, "collector_id"); cid != "" {
			a.Store.Read(func(st *State) {
				if c := findCollector(st, cid); c != nil {
					data["data"] = c.LastData
				}
			})
		}
		var tasks []Task
		a.Store.Read(func(st *State) {
			for i := len(st.Tasks) - 1; i >= 0 && len(tasks) < 50; i-- {
				if st.Tasks[i].ProjectID == pid {
					tasks = append(tasks, *st.Tasks[i])
				}
			}
		})
		data["tasks"] = tasks
	}
	return data
}

// Sum the latest value of each distinct source. Retain only the period
// where all sources have been sampled for the sparkline.
func (a *App) sumSources(pid string, sources []any, cfg map[string]any, now, since time.Time) map[string]any {
	if cfgBool(cfg, "daily", false) {
		since = time.Unix(beijingDay(now.Unix())*86400-28800, 0)
	}
	type entry struct {
		key string
		Point
	}
	var history []entry
	keys := map[string]bool{}
	var sum float64
	var at int64
	var found int
	for _, item := range sources {
		row, _ := item.(map[string]any)
		p, m := metricRef(pid, row, cfgStr(row, "metric"))
		k := metricKey(p, m)
		if keys[k] || m == "" {
			continue
		}
		keys[k] = true
		factor := cfgNum(row, "factor", 1)
		pts := a.Store.Metrics.Query(p, m, since, 0)
		if last, ok := a.currentPoint(p, m, since, pts); ok {
			sum += last.V * factor
			found++
			if at == 0 || last.T < at {
				at = last.T
			}
		}
		for _, pt := range pts {
			history = append(history, entry{k, Point{T: pt.T, V: pt.V * factor}})
		}
	}
	out := map[string]any{"available": found, "expected": len(keys)}
	if found > 0 {
		out["value"], out["at"] = sum, at
	}
	if cfgBool(cfg, "sparkline", true) {
		sort.Slice(history, func(i, j int) bool { return history[i].T < history[j].T })
		seen := map[string]float64{}
		var curve []Point
		var value float64
		for i, p := range history {
			value += p.V - seen[p.key]
			seen[p.key] = p.V
			if len(seen) == len(keys) && (i+1 == len(history) || history[i+1].T != p.T) {
				curve = append(curve, Point{T: p.T, V: value})
			}
		}
		out["spark"] = samplePoints(curve, 48)
	}
	return out
}

func nonNilPts(p []Point) []Point {
	if p == nil {
		return []Point{}
	}
	return p
}

type ResolvedWidget struct {
	*Widget
	Data map[string]any `json:"data"`
}

func (a *App) Board(projectID string) []ResolvedWidget {
	return a.boardForRange(projectID, "")
}

func (a *App) boardForRange(projectID, period string) []ResolvedWidget {
	var ws []*Widget
	a.Store.Read(func(st *State) {
		for _, w := range st.Widgets {
			if w.ProjectID == projectID {
				c := *w
				ws = append(ws, &c)
			}
		}
	})
	sort.SliceStable(ws, func(i, j int) bool { return ws[i].Order < ws[j].Order })
	if projectID == "" {
		hasChart := false
		for _, w := range ws {
			if w.Type == "chart" {
				hasChart = true
				break
			}
		}
		if !hasChart {
			if chart := a.defaultTrafficChart(); chart != nil {
				ws = append(ws, chart)
			}
		}
	}
	out := make([]ResolvedWidget, len(ws))
	now := time.Now()
	for i, w := range ws {
		data := a.resolveWidget(w, period, now)
		if metricRanges[period] > 0 && (w.Type == "stat" || w.Type == "chart" || w.Type == "ranking") {
			data["range"] = period
		}
		out[i] = ResolvedWidget{Widget: w, Data: data}
	}
	return out
}

// Public URL --------------------------------------------------------------------

var publicURL struct {
	sync.Mutex
	seen string
}

func (a *App) notePublicURL(u string) {
	publicURL.Lock()
	publicURL.seen = u
	publicURL.Unlock()
}

func (a *App) PublicURL() string {
	var configured, direct string
	a.Store.Read(func(st *State) { configured, direct = st.Settings.PublicURL, st.Settings.ListenURL })
	if configured != "" {
		return strings.TrimRight(configured, "/")
	}
	publicURL.Lock()
	defer publicURL.Unlock()
	if publicURL.seen != "" {
		return publicURL.seen
	}
	if direct != "" {
		return direct
	}
	return "http://<pilothouse-host>:<port>"
}

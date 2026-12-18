package app

import (
	"strings"
	"time"
)

type usageDisplay struct {
	mode    string
	minutes int
}

func validUsageBucketMinutes(minutes float64) bool {
	return minutes == 5 || minutes == 15 || minutes == 30 || minutes == 60
}

func (s Settings) usageDisplay() usageDisplay {
	minutes := s.UsageBucketMinutes
	if !validUsageBucketMinutes(float64(minutes)) {
		minutes = 5
	}
	return usageDisplay{mode: orDefault(s.UsageCurve, "cumulative"), minutes: minutes}
}

func (a *App) usageDisplay() usageDisplay {
	var d usageDisplay
	a.Store.Read(func(st *State) { d = st.Settings.usageDisplay() })
	return d
}

// Only known cumulative readings can be differenced. Explicit per-series
// metadata wins, including "gauge" for a provider's already bucketed series.
func usageCounter(metric, declared string) string {
	switch declared {
	case "total", "daily":
		return declared
	case "gauge", "interval":
		return ""
	}
	switch metric[strings.LastIndexByte(metric, '.')+1:] {
	case "traffic_gb", "traffic_mb", "traffic_bytes", "requests", "requests_today", "traffic_gb_today", "traffic_mb_today":
		return "daily"
	case "net_rx_mb_total", "net_tx_mb_total", "traffic_bytes_total", "requests_total", "traffic_mb_total", "traffic_gb_total":
		return "total"
	}
	return ""
}

func beijingDay(t int64) int64 { return (t + 8*3600) / 86400 }

// Attribute each increment to the time it was observed. Fixed wall-clock
// windows keep the same boundaries across refreshes, hosts and LIVE rates.
// A first observation may contain hours of traffic from before monitoring.
func (d usageDisplay) points(raw []Point, counter string, sampleLimit int) []Point {
	if len(raw) == 0 {
		return []Point{}
	}
	if counter == "" || d.mode == "cumulative" {
		return samplePoints(raw, sampleLimit)
	}
	step := int64(d.minutes) * 60
	pts := make([]Point, 0, min(len(raw), int(86400/step)+1))
	for i := 1; i < len(raw); i++ {
		prev, p := raw[i-1], raw[i]
		if p.V < 0 || prev.V < 0 || p.T <= prev.T {
			continue
		}
		// No baseline in the new day. A delayed provider reset must not turn
		// yesterday's total into an artificial spike at midnight.
		if counter == "daily" && beijingDay(prev.T) != beijingDay(p.T) {
			continue
		}
		if p.V >= prev.V {
			p.V -= prev.V
		} else if counter == "daily" {
			continue
		}
		// All supported periods divide an hour, including in UTC+8.
		p.T -= p.T % step
		if n := len(pts); n > 0 && pts[n-1].T == p.T {
			pts[n-1].V += p.V
		} else {
			pts = append(pts, p)
		}
	}
	return pts
}

func (a *App) plotSeries(pid, metric string, since time.Time, cfg, row, data map[string]any, d usageDisplay, bars *usageBreakdown) map[string]any {
	declared := orDefault(cfgStr(row, "counter"), cfgStr(cfg, "counter"))
	counter := usageCounter(metric, declared)
	if counter != "" {
		data["usageCurve"] = d.mode
		if d.mode == "interval" {
			data["usageBucketMinutes"] = d.minutes
		}
	}
	raw, prev := a.Store.Metrics.history(pid, metric, since)
	factor := cfgNum(row, "factor", 1)
	label := orDefault(cfgStr(row, "label"), metric)
	if bars != nil && pid != "" && (counter != "" || declared == "interval") {
		bars.add(pid, metric, label, orDefault(counter, declared), factor, prev, raw)
	}
	pts := d.points(raw, counter, 0)
	if factor != 1 {
		pts = append([]Point(nil), pts...)
		for i := range pts {
			pts[i].V *= factor
		}
	}
	display := pts
	if counter == "" {
		display = samplePoints(pts, 160)
	} else if d.mode == "cumulative" {
		display = samplePoints(pts, 400)
	}
	line := map[string]any{"metric": metric, "project": pid, "label": label, "points": nonNilPts(display)}
	for _, attr := range []string{"kind", "color", "stack"} {
		if value := cfgStr(row, attr); value != "" {
			line[attr] = value
		}
	}
	if bars != nil {
		line["counter"] = orDefault(counter, declared)
	}
	if !cfgBool(cfg, "featured", false) {
		return line
	}
	if len(pts) > 0 {
		peak := pts[0].V
		for _, p := range pts {
			peak = max(peak, p.V)
		}
		line["latest"] = pts[len(pts)-1].V
		line["peak"] = peak
	}
	if counter == "" || d.mode == "cumulative" {
		if latest, ok := a.currentPoint(pid, metric, since, raw); ok {
			line["latest"] = latest.V * factor
		}
	}
	return line
}

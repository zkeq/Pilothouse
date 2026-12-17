package app

import (
	"strings"
	"time"
)

func (a *App) usageMode() string {
	var mode string
	a.Store.Read(func(st *State) { mode = st.Settings.UsageCurve })
	return orDefault(mode, "interval")
}

// Only known cumulative readings can be differenced. Explicit per-series
// metadata wins, including "gauge" for a provider's already bucketed series.
func usageCounter(metric, declared string) string {
	switch declared {
	case "total", "daily":
		return declared
	case "gauge":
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

// Difference the raw samples before reducing the number of plotted points.
// A first observation may contain hours of traffic from before monitoring.
func usagePoints(raw []Point, counter, mode string, limit int) []Point {
	if len(raw) == 0 {
		return []Point{}
	}
	if counter == "" || mode == "cumulative" {
		return samplePoints(raw, limit)
	}
	pts := make([]Point, 0, len(raw))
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
		pts = append(pts, p)
	}
	return foldIncrements(pts, limit)
}

func foldIncrements(pts []Point, limit int) []Point {
	if limit <= 0 || len(pts) <= limit {
		return pts
	}
	// Fold consecutive increments by sum. Averaging them loses traffic.
	out := make([]Point, 0, limit)
	for i, p := range pts {
		if i*limit/len(pts) >= len(out) {
			out = append(out, p)
		} else {
			row := &out[len(out)-1]
			row.T = p.T
			row.V += p.V
		}
	}
	return out
}

func (a *App) plotSeries(pid, metric string, since time.Time, cfg, row, data map[string]any) map[string]any {
	counter := usageCounter(metric, orDefault(cfgStr(row, "counter"), cfgStr(cfg, "counter")))
	mode := ""
	if counter != "" {
		mode = a.usageMode()
		data["usageCurve"] = mode
	}
	raw := a.Store.Metrics.Query(pid, metric, since, 0)
	pts := usagePoints(raw, counter, mode, 0)
	limit := 160
	if counter != "" {
		limit = 400
	}
	display := pts
	if mode == "interval" {
		display = foldIncrements(pts, limit)
	} else {
		display = samplePoints(pts, limit)
	}
	line := map[string]any{"metric": metric, "label": orDefault(cfgStr(row, "label"), metric), "points": nonNilPts(display)}
	if cfgBool(cfg, "featured", false) && len(pts) > 0 {
		peak := pts[0].V
		for _, p := range pts {
			peak = max(peak, p.V)
		}
		line["latest"] = pts[len(pts)-1].V
		line["peak"] = peak
	}
	return line
}

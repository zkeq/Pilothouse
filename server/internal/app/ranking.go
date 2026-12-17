package app

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

type rankRow struct {
	Label  string  `json:"label"`
	Detail string  `json:"detail,omitempty"`
	Value  float64 `json:"value"`
	Share  float64 `json:"share"`
}

func validateRanking(cfg map[string]any) error {
	series, _ := cfg["series"].([]any)
	if cfgStr(cfg, "collector_id") != "" {
		if len(series) > 0 {
			return fmt.Errorf("排行列表只能选择一种数据来源")
		}
		return nil
	}
	if len(series) == 0 {
		return fmt.Errorf("排行列表需要 series 指标或 collector_id")
	}
	switch cfgStr(cfg, "agg") {
	case "", "last", "sum", "increase", "avg", "max":
	default:
		return fmt.Errorf("不支持的排行统计方式")
	}
	seen := map[string]bool{}
	for _, s := range series {
		row, _ := s.(map[string]any)
		metric := cfgStr(row, "metric")
		if metric == "" {
			return fmt.Errorf("排行每一行都需要 metric")
		}
		key := orDefault(cfgStr(row, "project"), cfgStr(cfg, "project")) + ":" + metric
		if seen[key] {
			return fmt.Errorf("排行指标重复：%s", metric)
		}
		seen[key] = true
	}
	return nil
}

// For a monotonically increasing counter a reset begins a new segment.
// Do not count the first observed cumulative value as traffic in the window.
func rankAggregate(pts []Point, agg string) (float64, bool) {
	if agg != "increase" {
		return aggregate(pts, agg)
	}
	if len(pts) < 2 {
		return 0, false
	}
	var value float64
	for i := 1; i < len(pts); i++ {
		prev, cur := pts[i-1].V, pts[i].V
		if cur < 0 || prev < 0 {
			return 0, false
		}
		if cur >= prev {
			value += cur - prev
		} else {
			value += cur
		}
	}
	return value, true
}

func (a *App) resolveRanking(w *Widget, since time.Time) map[string]any {
	cfg := w.Config
	rows := []rankRow{}
	var at int64
	missing := 0
	add := func(label, detail string, value float64, ok bool) {
		if !ok || value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
			missing++
			return
		}
		rows = append(rows, rankRow{Label: orDefault(label, "未记录"), Detail: detail, Value: value})
	}
	if cid := cfgStr(cfg, "collector_id"); cid != "" {
		var list []any
		a.Store.Read(func(st *State) {
			if c := findCollector(st, cid); c != nil && (w.ProjectID == "" || c.ProjectID == w.ProjectID) {
				list, _ = c.LastData.([]any)
				if c.LastRun != nil {
					at = c.LastRun.Unix()
				}
			}
		})
		label, detail, value := orDefault(cfgStr(cfg, "labelKey"), "label"), orDefault(cfgStr(cfg, "detailKey"), "detail"), orDefault(cfgStr(cfg, "valueKey"), "value")
		for _, entry := range list {
			item, _ := entry.(map[string]any)
			v, err := strconv.ParseFloat(strings.TrimSpace(fmt.Sprint(item[value])), 64)
			add(aStr(item, label), aStr(item, detail), v, err == nil)
		}
	} else {
		series, _ := cfg["series"].([]any)
		for _, s := range series {
			row, _ := s.(map[string]any)
			pid, metric := metricRef(orDefault(cfgStr(cfg, "project"), w.ProjectID), row, cfgStr(row, "metric"))
			pts := a.Store.Metrics.Query(pid, metric, since, 0)
			v, ok := rankAggregate(pts, cfgStr(cfg, "agg"))
			add(orDefault(cfgStr(row, "label"), metric), cfgStr(row, "detail"), v, ok)
			if len(pts) > 0 {
				at = max(at, pts[len(pts)-1].T)
			}
		}
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Value > rows[j].Value })
	total := 0.0
	for _, row := range rows {
		total += row.Value
	}
	if total > 0 {
		for i := range rows {
			rows[i].Share = rows[i].Value / total * 100
		}
	}
	// Shares use the entire dataset, including entries below the display limit.
	return map[string]any{"rows": rows[:min(200, len(rows))], "count": len(rows), "total": total, "missing": missing, "at": at}
}

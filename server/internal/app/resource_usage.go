package app

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"
)

type DetailMetric struct {
	Metric string `json:"metric"`
	Label  string `json:"label"`
	Unit   string `json:"unit"`
	Agg    string `json:"agg,omitempty"`
}
type ResourceDetail struct {
	Title   string         `json:"title,omitempty"`
	Metrics []DetailMetric `json:"metrics,omitempty"`
}

func (d *ResourceDetail) validate() error {
	if d == nil {
		return nil
	}
	seen := map[string]bool{}
	if len(d.Metrics) > 16 {
		return badRequest("详情最多显示 16 个指标")
	}
	for _, m := range d.Metrics {
		if strings.TrimSpace(m.Metric) == "" || seen[m.Metric] || !slices.Contains([]string{"", "last", "sum", "max", "min", "avg", "delta"}, m.Agg) {
			return badRequest("请检查详情指标名、重复项及汇总方式")
		}
		seen[m.Metric] = true
	}
	return nil
}

// Optional live adapters return the same shape as project metrics. A saved
// metric mapping always wins, regardless of the provider or resource kind.
type usageAdapter struct {
	kinds   []string
	metrics []DetailMetric
	ranges  []string
	fetch   func(context.Context, cdnTarget, string, time.Time) (cdnUsage, error)
}

var usageAdapters = map[string]usageAdapter{}

func (a *App) handleResourceUsage(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	return a.resourceUsage(r.Context(), r.PathValue("id"), r.PathValue("resource"), r.URL.Query().Get("range"))
}

func (a *App) resourceUsage(ctx context.Context, pid, rid, period string) (cdnUsage, error) {
	var resource Resource
	a.Store.Read(func(st *State) {
		p, r := findProject(st, pid), findResource(st, rid)
		if p != nil && r != nil && contains(r.ProjectIDs, p.ID) {
			resource = *r
			pid = p.ID
		}
	})
	if resource.ID == "" {
		return cdnUsage{}, notFound("项目中找不到该资源")
	}
	if d := resource.Detail; d != nil && len(d.Metrics) > 0 {
		return a.metricUsage(pid, d, period, time.Now())
	}
	if adapter, ok := usageAdapters[strings.ToLower(resource.Provider)]; ok && slices.Contains(adapter.kinds, resource.Kind) {
		return a.readCDNUsage(ctx, pid, rid, period)
	}
	return cdnUsage{}, nil
}

func (a *App) metricUsage(pid string, d *ResourceDetail, period string, now time.Time) (cdnUsage, error) {
	if period == "" {
		period = "24h"
	}
	duration := metricRanges[period]
	if duration <= 0 {
		return cdnUsage{}, badRequest("请选择有效的时间范围")
	}
	start := now.Add(-duration)
	out := cdnUsage{ResourceDetail: ResourceDetail{Title: orDefault(d.Title, "资源趋势"), Metrics: d.Metrics}, Ranges: []string{"1h", "6h", "24h", "7d", "30d"}, Range: period, Start: start.Unix(), End: now.Unix(), FetchedAt: now.Unix(), Series: map[string]cdnSeries{}}
	for _, m := range d.Metrics {
		pts := a.Store.Metrics.Query(pid, m.Metric, start, 0)
		line := cdnSeries{Points: nonNilPts(samplePoints(pts, 400))}
		if m.Agg == "" || m.Agg == "last" {
			if p, ok := a.currentPoint(pid, m.Metric, start, pts); ok {
				line.Value = &p.V
			}
		} else if v, ok := aggregate(pts, m.Agg); ok {
			line.Value = &v
		}
		out.Series[m.Metric] = line
	}
	return out, nil
}

// Validate the complete batch before changing history. Backfilled samples
// must not overwrite measured values or fire present-day alerts.
func (a *App) importMetricHistory(pid string, payload any) (int, error) {
	var found bool
	a.Store.Read(func(s *State) {
		if p := findProject(s, pid); p != nil && p.ID == pid {
			found = true
		}
	})
	if !found {
		return 0, notFound("请使用有效的项目 ID")
	}
	raw, err := json.Marshal(payload)
	var history map[string][]struct {
		T int64
		V *float64
	}
	if err != nil || json.Unmarshal(raw, &history) != nil {
		return 0, badRequest("历史数据应为指标名和时间点数组")
	}
	now := time.Now()
	count := 0
	for name, pts := range history {
		count += len(pts)
		if name == "" || count > 5000 {
			return 0, badRequest("请指定指标名，单次最多补录 5000 个点")
		}
		for _, p := range pts {
			if p.V == nil || p.T < now.Add(-metricRetention).Unix() || p.T > now.Unix() {
				return 0, badRequest("请使用过去 30 天内的秒级时间戳和数值")
			}
		}
	}
	m := a.Store.Metrics
	written := 0
	for name, pts := range history {
		for _, p := range pts {
			if m.addSample(pid, name, time.Unix(p.T, 0), *p.V, false) {
				written++
			}
		}
	}
	return written, nil
}

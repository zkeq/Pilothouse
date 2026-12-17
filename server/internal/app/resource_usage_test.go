package app

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestUsageWithCustomProvider(t *testing.T) {
	a, _ := testAgent(t)
	err := a.Store.Write(func(s *State) error {
		s.Resources = []*Resource{{ID: "r", ProjectIDs: []string{"p"}, Provider: "my-provider", Kind: "storage"}}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	topologyRequest(t, a, "PATCH", "/api/resources/r", `{"detail":{"title":"Storage","metrics":[{"metric":"disk","unit":"GB","label":"Bytes","agg":"max"}]}}`, 200)
	now := time.Now()
	a.Store.Metrics.Add("p", "disk", now.Add(-time.Minute), 10)
	n, err := a.importMetricHistory("p", map[string][]Point{"disk": {{T: now.Add(-time.Hour).Unix(), V: 20}, {T: now.Add(-time.Minute).Unix(), V: 40}}})
	if n != 1 || err != nil {
		t.Fatal(n, err)
	}
	u, err := a.resourceUsage(t.Context(), "p", "r", "7d")
	if err != nil || u.Title != "Storage" || u.Range != "7d" || len(u.Series["disk"].Points) != 2 || *u.Series["disk"].Value != 20 {
		t.Fatal(u, err)
	}
	if _, err := a.resourceUsage(t.Context(), "other", "r", ""); err == nil {
		t.Fatal("out of scope")
	}
	if _, err := a.importMetricHistory("p", map[string][]Point{"disk": {{T: now.Add(time.Hour).Unix(), V: 42}}}); err == nil {
		t.Fatal("future sample")
	}
	topologyRequest(t, a, "PATCH", "/api/resources/r", `{"detail":{"metrics":[{"metric":"disk"},{"metric":"disk"}]}}`, 400)
}

func TestUsageEdgeBuckets(t *testing.T) {
	now := time.Date(2026, 12, 16, 16, 12, 0, 0, time.UTC)
	start := now.Unix() - 720
	fetch := func(_ context.Context, args ...string) ([]byte, error) {
		text := strings.Join(args, " ")
		for _, key := range []string{"zone-a", "demo.example.com", "--Interval 5min", "2026-12-16T16:10:00Z"} {
			if !strings.Contains(text, key) {
				t.Error(text)
			}
		}
		return []byte(fmt.Sprintf(`{"Data":[{"TypeValue":[{"MetricName":"l7Flow_outFlux","Detail":[{"Timestamp":%d,"Value":5},{"Timestamp":%d,"Value":8},{"Timestamp":%d,"Value":99}]},{"MetricName":"l7Flow_outBandwidth","Detail":[{"Timestamp":%d,"Value":6},{"Timestamp":%d,"Value":2}]}]}]}`, start+300, start, start+600, start, start+300)), nil
	}
	u, err := fetchEdgeUsage(t.Context(), cdnTarget{domain: "demo.example.com", zone: "zone-a"}, "today", now, fetch)
	if err != nil || u.Start != start || u.Step != 300 || *u.Series["traffic"].Value != 13 || u.Series["traffic"].Points[0].T != start || *u.Series["bandwidth"].Value != 6 {
		t.Fatal(u, err)
	}
}

func TestSourceAggregation(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	a.Store.Metrics.Add("p", "count", now.Add(-time.Minute), 2)
	a.Store.Metrics.Add("p2", "bytes", now.Add(-time.Minute), 500)
	x := map[string]any{"project": "p", "metric": "count"}
	y := map[string]any{"project": "p2", "metric": "bytes", "factor": 0.001}
	data := a.ResolveWidget(&Widget{Type: "stat", Config: map[string]any{"sources": []any{x, x, y}}})
	if data["value"] != 2.5 || data["expected"] != 2 {
		t.Fatal(data)
	}
	chart := a.ResolveWidget(&Widget{Type: "chart", Config: map[string]any{"series": []any{y}}})
	if chart["series"].([]map[string]any)[0]["points"].([]Point)[0].V != 0.5 {
		t.Fatal(chart)
	}
}

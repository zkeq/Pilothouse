package app

import (
	"testing"
	"time"
)

func TestDefaultTrafficBoard(t *testing.T) {
	a, _ := testAgent(t)
	if len(a.Board("")) != 0 {
		t.Fatal("no traffic yet")
	}
	now := time.Now()
	add := func(metric string, v float64) {
		a.Store.Metrics.Add("p", metric, now.Add(-time.Minute), v)
	}
	add("cdn.traffic_mb", 1250)
	add("cdn.traffic_gb", 1.25)
	add("web.pv", 80)
	add("other.requests", 500)
	if err := a.Store.Write(func(s *State) error {
		s.Widgets = []*Widget{{ProjectID: "p", Type: "resources", Config: map[string]any{"topology": map[string]any{"groups": []any{
			map[string]any{"traffic_metric": "cdn.traffic_mb", "requests_metric": "front.hits"},
			map[string]any{"traffic_metric": "cdn.traffic_mb", "requests_metric": "front.hits"},
		}}}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	chart := a.Board("")[0]
	if got := chart.Data["series"].([]map[string]any); len(got) != 1 || got[0]["points"].([]Point)[0].V != 1.25 {
		t.Fatal(got)
	}
	if got := chart.Data["requestSeries"].([]map[string]any); len(got) != 0 {
		t.Fatal(got)
	}
	add("front.hits", 350)
	if got := a.Board("")[0].Data["requestSeries"].([]map[string]any); len(got) != 1 || got[0]["points"].([]Point)[0].V != 350 {
		t.Fatal(got)
	}
	if err := a.Store.Write(func(s *State) error {
		s.Widgets = []*Widget{{ID: "custom", Type: "chart", Config: map[string]any{"metric": "web.pv"}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if board := a.Board(""); len(board) != 1 || board[0].ID != "custom" || board[0].Data["requestSeries"] != nil {
		t.Fatal("custom chart changed")
	}
}

func TestTrafficBarsIgnoreRequestInterval(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	a.Store.Metrics.Add("p", "cdn.traffic_gb", now.Add(-time.Minute), 1)
	yesterday := (beijingDay(now.Unix())-1)*86400 - 8*3600
	a.Store.Metrics.Add("p", "cdn.requests", time.Unix(yesterday+3600, 0), 12)
	a.Store.Metrics.Add("p", "cdn.requests", time.Unix(yesterday+7200, 0), 22)
	for _, minutes := range []int{5, 15, 30, 60} {
		if err := a.Store.Write(func(s *State) error {
			s.Settings.UsageCurve = "interval"
			s.Settings.UsageBucketMinutes = minutes
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		for period, step := range map[string]int64{"1h": 300, "6h": 900, "24h": 3600, "7d": 86400, "30d": 86400} {
			d := a.boardForRange("", period)[0].Data
			b := d["breakdown"].(*usageBreakdown)
			if b.Step != step || d["usageBucketMinutes"] != minutes {
				t.Fatal(minutes, period)
			}
			rows := d["requestSeries"].([]map[string]any)
			if len(rows) != 1 || rows[0]["metric"] != "cdn.requests" {
				t.Fatal(rows)
			}
			if step == 86400 {
				pts := rows[0]["points"].([]Point)
				if len(b.Sources[0].Values) != int(metricRanges[period]/(24*time.Hour)) || len(pts) != 1 || pts[0] != (Point{T: yesterday, V: 22}) {
					t.Fatal(period, pts)
				}
			}
		}
	}
}

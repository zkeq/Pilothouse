package app

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"
)

func TestUsageFixedWindows(t *testing.T) {
	start := time.Date(2026, 12, 17, 2, 0, 0, 0, time.UTC).Unix()
	// A counter sampled by a mix of 5-second LIVE pulses and scheduled checks.
	raw := []Point{
		{start + 7, 100}, {start + 12, 101}, {start + 17, 101}, {start + 299, 104},
		{start + 300, 106}, {start + 310, 108}, {start + 585, 108},
		{start + 630, 109}, {start + 899, 112}, {start + 900, 114},
		{start + 1800, 114},
	}
	saved := slices.Clone(raw)
	for _, tc := range []struct {
		minutes int
		want    []Point
	}{
		{0, []Point{{start, 4}, {start + 300, 4}, {start + 600, 4}, {start + 900, 2}, {start + 1800, 0}}},
		{5, []Point{{start, 4}, {start + 300, 4}, {start + 600, 4}, {start + 900, 2}, {start + 1800, 0}}},
		{15, []Point{{start, 12}, {start + 900, 2}, {start + 1800, 0}}},
		{30, []Point{{start, 14}, {start + 1800, 0}}},
		{60, []Point{{start, 14}}},
	} {
		display := Settings{UsageCurve: "interval", UsageBucketMinutes: tc.minutes}.usageDisplay()
		for _, limit := range []int{0, 1, 48, 400} {
			got := display.points(raw, "daily", limit)
			if !slices.Equal(got, tc.want) {
				t.Fatalf("%d minutes, limit %d: %v", tc.minutes, limit, got)
			}
		}
		if !slices.Equal(display.points(raw, "", 0), saved) {
			t.Error("gauge changed")
		}
	}
	if !slices.Equal(raw, saved) {
		t.Fatal("original samples changed")
	}
	// A container restart counts the value after reset exactly once.
	reset := []Point{{start, 30}, {start + 10, 40}, {start + 30, 2}, {start + 32, 3}}
	if pts := (Settings{UsageCurve: "interval"}).usageDisplay().points(reset, "total", 0); len(pts) != 1 || pts[0].V != 13 {
		t.Fatal(pts)
	}
}

func TestBoardRangeMatchesProjectPulseAndDailyHistory(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	cfg := map[string]any{"metric": "cdn.requests", "range": "6h", "featured": true}
	a.Store.Write(func(st *State) error {
		st.Widgets = []*Widget{{ID: "w", ProjectID: "p", Type: "chart", Config: cfg}}
		return nil
	})
	for i, hours := range []int{400, 100, 50, 18, 10, 5, 2, 0} {
		a.Store.Metrics.Add("p", "cdn.requests", now.Add(-time.Duration(hours)*time.Hour), float64(i+1))
	}
	type Chart struct {
		From, To int64
		Mode     string
		Total    float64
		Points   []Point
		Series   []struct{ Points []Point }
	}
	for _, tc := range []struct {
		r            string
		hours, count int
	}{{"1h", 1, 1}, {"6h", 6, 3}, {"12h", 12, 4}, {"24h", 24, 5}, {"3d", 72, 6}, {"7d", 168, 7}, {"30d", 720, 8}} {
		for _, method := range []string{"GET", "POST"} {
			url := "/api/projects/p"
			if method == "POST" {
				url += "/live"
			}
			var project struct {
				Board []struct {
					Data   Chart
					Config struct{ Range string }
				}
			}
			raw := topologyRequest(t, a, method, url+"?range="+tc.r, "{}", 200)
			if err := json.Unmarshal([]byte(raw), &project); err != nil || len(project.Board) != 1 {
				t.Fatal(raw)
			}
			w := project.Board[0]
			if w.Config.Range != "6h" || w.Data.To-w.Data.From != int64(tc.hours*3600) || len(w.Data.Series) != 1 || len(w.Data.Series[0].Points) != tc.count {
				t.Fatal(method, tc, w)
			}
		}
		raw := topologyRequest(t, a, "GET", "/api/metrics?display=daily&project=p&metric=cdn.requests&range="+tc.r, "", 200)
		var c Chart
		if json.Unmarshal([]byte(raw), &c) != nil || c.Mode != "cumulative" || c.Total != 8 || len(c.Points) != tc.count || c.To-c.From != int64(tc.hours*3600) {
			t.Fatal(tc, raw)
		}
	}
	if cfg["range"] != "6h" || len(a.Board("p")[0].Data["series"].([]map[string]any)[0]["points"].([]Point)) != 3 {
		t.Fatal("view changed saved range")
	}
}

func TestUsageBucketSettings(t *testing.T) {
	a, _ := testAgent(t)
	const path = "/api/settings"
	if settings := a.publicSettings(); settings["usageCurve"] != "cumulative" || settings["usageBucketMinutes"] != 5 {
		t.Fatal("incorrect default")
	}
	for _, bad := range []string{"0", "-1", "5.5", "7", "30.5", "45", "61", "null", "true"} {
		topologyRequest(t, a, "PATCH", path, fmt.Sprintf(`{"usageCurve":"interval","usageBucketMinutes":%s}`, bad), 400)
	}
	if a.publicSettings()["usageCurve"] != "cumulative" {
		t.Fatal("invalid request partially applied")
	}
	now := time.Now().Truncate(15 * time.Minute).Add(-15 * time.Minute)
	metric := "api.requests_total"
	for i := 0; i <= 14; i++ {
		a.Store.Metrics.Add("p", metric, now.Add(time.Duration(i)*time.Minute), float64(20+i))
	}
	w := &Widget{Type: "chart", ProjectID: "p", Config: map[string]any{"series": []any{map[string]any{"metric": metric}}, "featured": true}}
	check := func(minutes int, want []Point, peak float64) {
		t.Helper()
		data := a.ResolveWidget(w)
		line := data["series"].([]map[string]any)[0]
		if data["usageBucketMinutes"] != minutes || !slices.Equal(line["points"].([]Point), want) || line["peak"] != peak || line["latest"] != want[len(want)-1].V {
			t.Fatal(data)
		}
		stat := a.ResolveWidget(&Widget{Type: "stat", ProjectID: "p", Config: map[string]any{"metric": metric}})
		if stat["value"] != float64(34) || !slices.Equal(stat["spark"].([]Point), want) {
			t.Fatal(stat)
		}
	}
	topologyRequest(t, a, "PATCH", path, `{"usageCurve":"interval"}`, 200)
	check(5, []Point{{now.Unix(), 4}, {now.Unix() + 300, 5}, {now.Unix() + 600, 5}}, 5)
	for _, minutes := range []int{30, 60} {
		topologyRequest(t, a, "PATCH", path, fmt.Sprintf(`{"usageBucketMinutes":%d}`, minutes), 200)
		if a.publicSettings()["usageBucketMinutes"] != minutes {
			t.Fatalf("setting did not persist: %d", minutes)
		}
		check(minutes, []Point{{now.Truncate(time.Duration(minutes) * time.Minute).Unix(), 14}}, 14)
	}
	topologyRequest(t, a, "PATCH", path, `{"usageBucketMinutes":15}`, 200)
	check(15, []Point{{now.Unix(), 14}}, 14)
	topologyRequest(t, a, "PATCH", path, `{"usageCurve":"cumulative"}`, 200)
	if a.publicSettings()["usageBucketMinutes"] != 15 || len(a.ResolveWidget(w)["series"].([]map[string]any)[0]["points"].([]Point)) != 15 {
		t.Fatal("cumulative mode changed")
	}
	topologyRequest(t, a, "PATCH", path, `{"usageCurve":"interval"}`, 200)
	check(15, []Point{{now.Unix(), 14}}, 14)
	// No clock dependency near midnight: use the beginning of today's UTC+8 day.
	day := beijingDay(time.Now().Unix())*86400 - 8*3600
	for i, v := range []float64{28, 31, 32, 34} {
		a.Store.Metrics.Add("p", "cdn.requests", time.Unix(day+int64(i), 0), v)
	}
	var curve struct {
		UsageBucketMinutes int
		Total              float64
		Points             []Point
	}
	body := topologyRequest(t, a, "GET", "/api/metrics?project=p&metric=cdn.requests&display=daily", "", 200)
	if json.Unmarshal([]byte(body), &curve) != nil || curve.UsageBucketMinutes != 15 || curve.Total != 34 || !slices.Equal(curve.Points, []Point{{day, 6}}) {
		t.Fatal(body)
	}
}

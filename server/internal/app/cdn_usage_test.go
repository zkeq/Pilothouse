package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCDNUsageDirect(t *testing.T) {
	now := time.Date(2026, 12, 16, 16, 12, 0, 0, time.UTC)
	start := now.Unix() - 720
	var calls atomic.Int32
	fetch := func(ctx context.Context, path string, q url.Values) ([]byte, error) {
		calls.Add(1)
		if q.Get("domains") != "app.example.com" || q.Get("granularity") != "5min" || q.Get("start_date") != "2026-12-17" || q.Get("end_date") != "2026-12-17" || q.Get("area") != "china" {
			t.Error(q)
		}
		if path == "/cdn/stat/request.json" {
			return nil, errors.New("unavailable")
		}
		return []byte(fmt.Sprintf(`{"code":200,"data":{"overall":8.25,"result":[{"date":"2026-12-17","start":%d,"data":[0,7,12,0,0]}]}}`, start)), nil
	}
	for range 2 {
		usage, err := fetchCDNUsage(t.Context(), "app.example.com", "china", "today", now, fetch)
		if err != nil || usage.Start != start || len(usage.Series) != 3 {
			t.Fatal(usage, err)
		}
		for _, series := range usage.Series {
			if len(series.Points) != 2 || series.Points[0].T != start || series.Points[1].T != start+300 || series.Points[1].V != 7 || series.Value == nil || *series.Value != 8.25 {
				t.Fatal(series)
			}
		}
	}
	if calls.Load() != 8 {
		t.Fatal("reopen must make a fresh request")
	}
	w, _ := cdnWindow("today", now)
	if _, ok := parseCDNSeries([]byte(`{"code":403,"data":{}}`), w, now.Unix()); ok {
		t.Fatal("bad response accepted")
	}
}

func TestCDNUsageHistory(t *testing.T) {
	now := time.Date(2026, 12, 1, 2, 12, 0, 0, time.FixedZone("UTC+8", 8*3600))
	today := now.Add(-132 * time.Minute).Unix()
	for _, tc := range []struct {
		period, first string
		days          int64
	}{{"7d", "2026-11-25", 7}, {"30d", "2026-11-02", 30}} {
		fetch := func(_ context.Context, path string, q url.Values) ([]byte, error) {
			if q.Get("granularity") != "hour" || q.Get("start_date") != tc.first || q.Get("end_date") != "2026-12-01" {
				t.Error(q)
			}
			return []byte(fmt.Sprintf(`{"code":200,"data":{"overall":10,"result":[
				{"date":"2026-12-01","start":%d,"data":[0,5,99]},
				{"date":"2026-11-30","start":%d,"data":[2,null,3]},
				{"date":"2026-11-30","start":%d,"data":[20]},
				{"date":"2026-10-31","start":%d,"data":[8]}]}}`, today, today-86400, today-86400, today-31*86400)), nil
		}
		u, err := fetchCDNUsage(t.Context(), "a.example.com", "china", tc.period, now, fetch)
		p := u.Series["traffic"].Points
		if err != nil || u.Step != 3600 || u.End-u.Start != tc.days*86400 || len(p) != 4 || p[0].T != today-86400 || p[1].T != today-86400+7200 || p[2].V != 0 || p[3].V != 5 || *u.Series["traffic"].Value != 10 {
			t.Fatal(tc, u, err)
		}
	}
}

func TestCDNRollingDay(t *testing.T) {
	now := time.Date(2026, 12, 1, 16, 7, 0, 0, time.UTC)
	today := now.Unix() - 420
	fetch := func(_ context.Context, path string, q url.Values) ([]byte, error) {
		if q.Get("granularity") != "5min" || q.Get("start_date") != "2026-12-01" || q.Get("end_date") != "2026-12-02" {
			t.Error(q)
		}
		prev, current := 1, 3
		if strings.Contains(path, "flux_hitrate") {
			prev, current = 10, 90
		}
		return []byte(fmt.Sprintf(`{"code":200,"data":{"overall":999,"result":[
			{"date":"2026-12-01","start":%d,"data":[777,%d]},
			{"date":"2026-12-02","start":%d,"data":[%d,555]}]}}`, today-86400, prev, today, current)), nil
	}
	u, err := fetchCDNUsage(t.Context(), "a.example.com", "china", "24h", now, fetch)
	if err != nil || u.End != today+300 || u.Start != u.End-86400 || u.Step != 300 {
		t.Fatal(u, err)
	}
	for key, want := range map[string]float64{"traffic": 4, "request": 4, "bandwidth": 3, "flux_hitrate": 70} {
		s := u.Series[key]
		if len(s.Points) != 2 || s.Points[0].T != u.Start || s.Value == nil || *s.Value != want {
			t.Fatal(key, s)
		}
	}
	delete(u.Series, "traffic")
	summarizeCDNWindow(u.Series)
	if u.Series["flux_hitrate"].Value != nil {
		t.Fatal("missing traffic must not imply a hit rate")
	}
	w, err := cdnWindow("24h", now.Add(-5*time.Minute))
	if err != nil || w.end.Unix() != today || w.start.Unix() != today-86400 {
		t.Fatal(w, err)
	}
}

func TestCDNUsageResourceScope(t *testing.T) {
	a, _ := testAgent(t)
	if err := a.Store.Write(func(s *State) error {
		s.Resources = []*Resource{
			{ID: "a", Kind: "cdn", Provider: "dogecloud", ProjectIDs: []string{"p"}, Endpoint: "https://app.example.com/"},
			{ID: "b", Kind: "cdn", Provider: "dogecloud", ProjectIDs: []string{"other"}, Endpoint: "app.example.com"},
			{ID: "c", Kind: "cdn", Provider: "dogecloud", ProjectIDs: []string{"p"}, Endpoint: "a.example.com,b.example.com"},
			{ID: "d", Kind: "container", Provider: "dogecloud", ProjectIDs: []string{"p"}},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	target, err := a.cdnResource("p", "a")
	if target.domain != "app.example.com" || target.area != "china" || err != nil {
		t.Fatal(target, err)
	}
	for id, code := range map[string]int{"b": 404, "c": 400, "d": 404, "absent": 404} {
		topologyRequest(t, a, "GET", "/api/projects/p/resources/"+id+"/cdn-usage", "", code)
	}
	t.Setenv("DOGECLOUD_ACCESS_KEY", "incomplete")
	t.Setenv("DOGECLOUD_SECRET_KEY", "")
	topologyRequest(t, a, "GET", "/api/projects/p/resources/a/cdn-usage", "", 400)
	topologyRequest(t, a, "GET", "/api/projects/p/resources/a/usage?range=90d", "", 400)
	if len(a.Store.Metrics.Names("p")) != 0 {
		t.Fatal("detail polluted local history")
	}
}

func TestUsageCurves(t *testing.T) {
	midnight := time.Date(2026, 12, 16, 16, 0, 0, 0, time.UTC).Unix()
	pts := []Point{{midnight - 600, 42}, {midnight - 300, 50}, {midnight, 1}, {midnight + 300, 5}, {midnight + 600, 5}}
	display := Settings{UsageCurve: "interval"}.usageDisplay()
	delta := display.points(pts, "daily", 400)
	if len(delta) != 3 || delta[0].V != 8 || delta[1].V != 4 || delta[2].V != 0 || pts[1].V != 50 {
		t.Fatal(delta)
	}
	reset := display.points(pts, "total", 400)
	if len(reset) != 4 || reset[1].V != 1 {
		t.Fatal(reset)
	}
	folded := Settings{UsageCurve: "interval", UsageBucketMinutes: 15}.usageDisplay().points(pts, "daily", 1)
	if len(folded) != 2 || folded[0].V != 8 || folded[1].V != 4 {
		t.Fatal(folded)
	}
	for _, key := range []string{"cdn.visits_5m", "server.net_tx_kbps", "cpu_pct", "pma.mem_mb"} {
		if usageCounter(key, "") != "" {
			t.Fatal(key)
		}
	}
	if usageCounter("cdn.requests", "gauge") != "" {
		t.Fatal("override")
	}
	a, _ := testAgent(t)
	now := time.Now()
	a.Store.Metrics.Add("p", "a.net_rx_mb_total", now.Add(-time.Minute), 10)
	a.Store.Metrics.Add("p", "a.net_rx_mb_total", now, 14)
	w := &Widget{Type: "chart", ProjectID: "p", Config: map[string]any{"metric": "a.net_rx_mb_total"}}
	check := func(mode string, n int, v float64) {
		data := a.ResolveWidget(w)
		points := data["series"].([]map[string]any)[0]["points"].([]Point)
		if len(points) != n || points[n-1].V != v || data["usageCurve"] != mode {
			t.Fatal(data)
		}
	}
	check("cumulative", 2, 14)
	topologyRequest(t, a, "PATCH", "/api/settings", `{"usageCurve":"bad"}`, 400)
	check("cumulative", 2, 14)
	res := topologyRequest(t, a, "GET", "/api/metrics?project=p&metric=a.net_rx_mb_total&display=daily", "", 200)
	if !strings.Contains(res, `"mode":"cumulative"`) || !strings.Contains(res, `"total":14`) {
		t.Fatal(res)
	}
	topologyRequest(t, a, "PATCH", "/api/settings", `{"usageCurve":"interval"}`, 200)
	check("interval", 1, 4)
	var raw []Point
	if err := json.Unmarshal([]byte(topologyRequest(t, a, "GET", "/api/metrics?project=p&metric=a.net_rx_mb_total", "", 200)), &raw); err != nil || len(raw) != 2 || raw[0].V != 10 {
		t.Fatal(raw, err)
	}
}

package app

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestUsageBucketsAndOriginalSamples(t *testing.T) {
	midnight := time.Date(2026, 12, 17, 0, 0, 0, 0, time.FixedZone("CST", 8*3600)).Unix()
	b := &usageBreakdown{From: midnight - 3600, To: midnight + 7200, Step: 3600}
	readings := []Point{{midnight - 1800, 85}, {midnight + 10, 5}, {midnight + 600, 10}, {midnight + 650, 9}, {midnight + 3800, 10}}
	b.add("a", "traffic", "A", "daily", .5, Point{midnight - 3650, 75}, readings)
	b.add("a", "traffic", "A", "daily", .5, Point{}, readings)
	b.add("b", "traffic", "B", "daily", 1, Point{}, []Point{{midnight + 4000, 220}, {midnight + 4500, 225}})
	b.add("c", "traffic", "C", "total", 1, Point{midnight - 3700, 300}, []Point{{midnight - 600, 325}, {midnight + 1200, 4}})
	b.add("d", "traffic", "D", "interval", 1, Point{}, []Point{{midnight + 100, 10}, {midnight + 300, 4}})
	if len(b.Sources) != 4 || b.Step != 3600 {
		t.Fatalf("unexpected sources: %+v", b)
	}
	for i, want := range []string{"[5,5,0,null]", "[null,null,5,null]", "[25,4,null,null]", "[null,14,null,null]"} {
		got, _ := json.Marshal(b.Sources[i].Values)
		if string(got) != want {
			t.Errorf("source %d: got %s want %s", i, got, want)
		}
	}
	if readings[2].V != 10 {
		t.Fatal("changed the historical line")
	}
	week := newUsageBreakdown(midnight+300-7*86400, midnight+300)
	week.add("a", "traffic", "A", "daily", 1, Point{}, []Point{{midnight - 3600, 20}, {midnight - 300, 25}, {midnight + 300, 6}})
	got, _ := json.Marshal(week.Sources[0].Values)
	if string(got) != "[null,null,null,null,null,25,6]" {
		t.Fatalf("daily readings: %s", got)
	}
}

func TestUsageViewPreviewAndSave(t *testing.T) {
	a, _ := testAgent(t)
	if err := a.Store.Write(func(s *State) error {
		s.Widgets = []*Widget{{ID: "w", Type: "chart", Config: map[string]any{"series": []any{map[string]any{"project": "p", "metric": "cdn.traffic_mb", "factor": 0.001}}}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	a.Store.Metrics.Add("p", "cdn.traffic_mb", now.Add(-time.Hour), 100)
	a.Store.Metrics.Add("p", "cdn.traffic_mb", now.Add(-time.Minute), 200)
	view := `{"columns":7,"mobileColumns":2,"height":240,"code":"function Widget(){return null}","inputs":[{"project":"p","metric":"cdn.traffic_mb"}]}`
	res := topologyRequest(t, a, "POST", "/api/widgets/preview", `{"id":"w","range":"7d","view":`+view+`}`, 200)
	for _, want := range []string{`"inputs":`, `"breakdown":`, `"counter":"daily"`, `"v":0.2`, `"v":200`} {
		if !strings.Contains(res, want) {
			t.Fatalf("preview missing %s: %s", want, res)
		}
	}
	topologyRequest(t, a, "PATCH", "/api/widgets/w", `{"view":{"columns":13}}`, 400)
	if strings.Contains(topologyRequest(t, a, "GET", "/api/boards/overview", "", 200), `"view":`) {
		t.Fatal("preview mutated widget")
	}
	topologyRequest(t, a, "PATCH", "/api/widgets/w", `{"view":`+view+`}`, 200)
	res = topologyRequest(t, a, "GET", "/api/boards/overview?range=7d", "", 200)
	if !strings.Contains(res, `"columns":7`) || !strings.Contains(res, `"v":0.2`) {
		t.Fatalf("saved view or original data missing: %s", res)
	}
	topologyRequest(t, a, "POST", "/api/projects/p/sources", `{"name":"example","prefix":"test.","command":"echo 1","interval":60}`, 400)
}

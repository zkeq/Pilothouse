package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestLatestLivePointIsNotAveraged(t *testing.T) {
	a, _ := testAgent(t)
	at := time.Now()
	for i := 1; i <= 200; i++ {
		a.Store.Metrics.Add("p", "cpu_pct", at.Add(-time.Duration(i)*time.Second), 2)
	}
	a.Store.Metrics.Add("p", "cpu_pct", at, 97)
	for _, n := range []int{1, 2, 60, 160} {
		points := a.Store.Metrics.Query("p", "cpu_pct", at.Add(-time.Hour), n)
		if len(points) > n || points[len(points)-1].V != 97 || points[len(points)-1].T != at.Unix() {
			t.Fatalf("missing latest point, limit %d", n)
		}
	}
}

func TestProjectPulseIsScopedAndDeduplicated(t *testing.T) {
	a, _ := testAgent(t)
	var calls atomic.Int32
	started := make(chan struct{})
	resume := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			close(started)
			<-resume
		}
		w.WriteHeader(200)
	}))
	defer upstream.Close()
	a.Store.Write(func(s *State) error {
		for _, id := range []string{"target", "disabled", "push", "unrelated"} {
			c := &Collector{ID: id, Type: "http", Enabled: id != "disabled", Interval: 300, ProjectID: "p", Config: map[string]string{"url": upstream.URL}}
			if id == "push" {
				c.Type = "push"
			}
			if id == "unrelated" {
				c.ProjectID = "other"
				now := time.Now()
				c.LastRun = &now
				c.LastRecorded = &now
			}
			s.Collectors = append(s.Collectors, c)
		}
		return nil
	})
	first := a.Scheduler.schedule("target", liveScope{projectID: "p"})
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		close(resume)
		t.Fatal("probe did not start")
	}
	second := a.Scheduler.schedule("target", liveScope{projectID: "p"})
	a.Scheduler.tick()
	close(resume)
	if first != second || first == nil {
		t.Fatal("no sharing between viewers")
	}
	<-first
	pulse := func() {
		body := topologyRequest(t, a, "POST", "/api/projects/p/live", "{}", 200)
		var resp struct {
			Live struct {
				Fresh, Total int
				LastRun      time.Time
			}
		}
		if json.Unmarshal([]byte(body), &resp) != nil || resp.Live.Fresh != 1 || resp.Live.Total != 1 || resp.Live.LastRun.IsZero() {
			t.Fatal("incorrect live state")
		}
	}
	pulse()
	if calls.Load() != 1 {
		t.Fatal("unexpected extra probe")
	}
	a.Store.Write(func(s *State) error {
		before := time.Now().Add(-5 * time.Second)
		s.Collectors[0].LastRun = &before
		return nil
	})
	if a.Scheduler.schedule("target", liveScope{}) != nil {
		t.Fatal("background period changed")
	}
	pulse()
	if calls.Load() != 2 {
		t.Fatal("live request did not resample")
	}
	a.Store.Read(func(s *State) {
		if s.Collectors[0].Interval != 300 || s.Collectors[1].LastRun != nil || s.Collectors[2].LastRun != nil {
			t.Fatal("unrelated collector changed")
		}
	})
	topologyRequest(t, a, "POST", "/api/projects/missing/live", "{}", 404)
}

func TestServerPulseAcrossProjects(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	if err := a.Store.Write(func(s *State) error {
		s.Servers = []*Server{{ID: "host", Name: "test-host"}, {ID: "other"}}
		s.Projects = append(s.Projects, &Project{ID: "p2", Name: "second"})
		for _, v := range []struct{ id, project, server, kind string }{
			{"health", "p", "host", "server"},
			{"one", "p", "host", "docker"},
			{"two", "p2", "host", "docker"},
			{"disabled", "p2", "host", "docker"},
			{"elsewhere", "p", "other", "docker"},
			{"external", "p", "host", "http"},
			{"custom", "p", "host", "ssh_command"},
			{"pushed", "p", "host", "push"},
		} {
			c := &Collector{ID: v.id, ProjectID: v.project, Type: v.kind, Config: map[string]string{"serverId": v.server}, Interval: 300, Enabled: v.id != "disabled"}
			// Reuse a fresh host sample. Missing container names exercise
			// actual probe completion and logging without invoking Docker.
			if v.id == "health" {
				c.LastRun = &now
			}
			s.Collectors = append(s.Collectors, c)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		raw := topologyRequest(t, a, "POST", "/api/servers/host/live", "{}", 200)
		var out struct {
			Server struct{ ID string }
			Live   struct {
				Fresh, Total int
				LastRun      time.Time
			}
			Samples []Collector
		}
		if err := json.Unmarshal([]byte(raw), &out); err != nil {
			t.Fatal(err)
		}
		if out.Server.ID != "host" || out.Live.Fresh != 3 || out.Live.Total != 3 || out.Live.LastRun.IsZero() || len(out.Samples) != 2 {
			t.Fatal("unexpected server pulse")
		}
	}
	a.Store.Read(func(s *State) {
		for _, c := range s.Collectors {
			want := 0
			if c.ID == "one" || c.ID == "two" {
				want = 1
			}
			if len(s.ProbeLogs[c.ID]) != want || c.Interval != 300 {
				t.Errorf("unexpected sampling for %s", c.ID)
			}
			if c.ID != "health" && want == 0 && c.LastRun != nil {
				t.Errorf("unrelated collector ran: %s", c.ID)
			}
		}
	})
	topologyRequest(t, a, "POST", "/api/servers/not-found/live", "{}", 404)
}

func TestLiveValuesDoNotChangeHistoryOrDelayScheduledSamples(t *testing.T) {
	a, _ := testAgent(t)
	var code atomic.Int32
	code.Store(201)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(int(code.Load()))
	}))
	defer server.Close()
	previous := time.Now().Add(-2 * time.Minute)
	a.Store.Metrics.Add("p", "api.status_code", previous, 200)
	if err := a.Store.Write(func(st *State) error {
		st.Collectors = []*Collector{{ID: "target", Type: "http", ProjectID: "p", MetricPrefix: "api.", Interval: 300, Enabled: true,
			LastRecorded: &previous, LastRun: &previous, Config: map[string]string{"url": server.URL}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 3; i++ {
		code.Store(int32(201 + i))
		a.Store.Write(func(st *State) error {
			old := time.Now().Add(-6 * time.Second)
			st.Collectors[0].LastRun = &old
			return nil
		})
		topologyRequest(t, a, "POST", "/api/projects/p/live", "{}", 200)
		a.Scheduler.tick()
		want := float64(201 + i)
		w := &Widget{Type: "chart", ProjectID: "p", Config: map[string]any{"metric": "api.status_code", "featured": true}}
		line := a.ResolveWidget(w)["series"].([]map[string]any)[0]
		if pts := line["points"].([]Point); len(pts) != 1 || pts[0].V != 200 || line["peak"] != float64(200) || line["latest"] != want {
			t.Fatalf("live read changed chart: %v", line)
		}
		w.Type = "stat"
		stat := a.ResolveWidget(w)
		if stat["value"] != want || len(stat["spark"].([]Point)) != 1 {
			t.Fatal(stat)
		}
	}
	a.Store.Write(func(st *State) error {
		c := st.Collectors[0]
		if !c.LastRecorded.Equal(previous) {
			t.Errorf("live reset history clock")
		}
		due := time.Now().Add(-6 * time.Minute)
		c.LastRecorded = &due
		return nil
	})
	job := a.Scheduler.schedule("target", liveScope{})
	if job == nil {
		t.Fatal("fresh LIVE value suppressed due sample")
	}
	<-job
	history := a.Store.Metrics.Query("p", "api.status_code", time.Time{}, 0)
	if len(history) != 2 || history[1].V != 203 {
		t.Fatal(history)
	}
}

func TestNetworkBaselinesAreIndependent(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	measure := func(history bool, seconds int, mb float64) float64 {
		v := map[string]float64{}
		a.Scheduler.networkRates(netKey{"c", history}, netSample{rx: mb * 1048576, at: now.Add(time.Duration(seconds) * time.Second)}, v)
		return v["net_rx_mb"]
	}
	measure(true, 0, 1)
	measure(false, 290, 70)
	if measure(false, 295, 90) != 20 || measure(true, 300, 101) != 100 {
		t.Fatal("network deltas used the wrong clock")
	}
}

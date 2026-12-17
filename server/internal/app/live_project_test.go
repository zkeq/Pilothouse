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

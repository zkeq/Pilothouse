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
	first := a.Scheduler.schedule("target", "p")
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		close(resume)
		t.Fatal("probe did not start")
	}
	second := a.Scheduler.schedule("target", "p")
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
	if a.Scheduler.schedule("target", "") != nil {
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

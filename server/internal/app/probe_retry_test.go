package app

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func retryApp(t *testing.T, respond func(int32) int) (*App, *atomic.Int32) {
	t.Helper()
	a, _ := testAgent(t)
	if a.Scheduler.retryDelay != 10*time.Second {
		t.Fatal("unexpected retry interval")
	}
	a.Scheduler.retryDelay = time.Millisecond
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(respond(calls.Add(1)))
	}))
	t.Cleanup(srv.Close)
	a.Store.Write(func(st *State) error {
		st.Collectors = []*Collector{{ID: "check", Type: "http", Enabled: true, ProjectID: "p", FailAfter: 2,
			MetricPrefix: "api.", Config: map[string]string{"url": srv.URL}}}
		st.Rules = []*AlertRule{{ID: "up", Enabled: true, ProjectID: "p", Metric: "api.up", Op: "==", Threshold: 0, For: 2}}
		return nil
	})
	return a, &calls
}

func waitProbe(t *testing.T, done <-chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("probe did not finish")
	}
}

func TestProbeRetryRecovers(t *testing.T) {
	a, calls := retryApp(t, func(n int32) int {
		if n < 3 {
			return 503
		}
		return 200
	})
	waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
	a.Store.Read(func(st *State) {
		c := st.Collectors[0]
		if calls.Load() != 3 || c.FailCount != 0 || c.LastStatus != StatusOK || len(st.Alerts) != 0 || st.Rules[0].breaches != 0 {
			t.Error("transient failure affected alerts or retried after success")
		}
	})
	if pts := a.Store.Metrics.Query("p", "api.up", time.Now().Add(-time.Hour), 100); len(pts) != 1 || pts[0].V != 1 {
		t.Fatalf("unexpected history: %v", pts)
	}
}

func TestProbeRetryAndLiveAreIndependent(t *testing.T) {
	a, calls := retryApp(t, func(n int32) int {
		if n <= 5 {
			return 503
		}
		return 200
	})
	live := liveScope{projectID: "p"}
	waitProbe(t, a.Scheduler.schedule("check", live))
	a.Store.Read(func(st *State) {
		if calls.Load() != 1 || st.Collectors[0].FailCount != 0 || st.Rules[0].breaches != 0 || st.Collectors[0].LastRecorded != nil {
			t.Error("LIVE failure counted as scheduled")
		}
	})
	waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
	a.Store.Write(func(st *State) error {
		if calls.Load() != 5 || st.Collectors[0].FailCount != 4 || st.Rules[0].breaches != 1 || len(st.Alerts) != 1 || st.Alerts[0].Source != "collector:check" {
			t.Fatal("expected one collector alert after four scheduled failures and one rule evaluation")
		}
		st.Collectors[0].LastRun = nil
		return nil
	})
	waitProbe(t, a.Scheduler.schedule("check", live))
	a.Store.Write(func(st *State) error {
		if calls.Load() != 6 || st.Alerts[0].Status != "firing" || st.Collectors[0].FailCount != 4 || st.Rules[0].breaches != 1 {
			t.Error("LIVE success cleared an alert or counter")
		}
		st.Collectors[0].LastRecorded = nil
		return nil
	})
	waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
	a.Store.Read(func(st *State) {
		if calls.Load() != 7 || st.Alerts[0].Status != "resolved" || st.Collectors[0].FailCount != 0 || st.Rules[0].breaches != 0 {
			t.Error("scheduled recovery did not clear alert")
		}
	})
}

func TestProbeRetryStopsOnDisable(t *testing.T) {
	var a *App
	var calls *atomic.Int32
	a, calls = retryApp(t, func(n int32) int {
		a.Store.Write(func(st *State) error {
			st.Collectors[0].Enabled = false
			return nil
		})
		return 503
	})
	waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
	a.Store.Read(func(st *State) {
		if calls.Load() != 1 || len(st.Alerts) != 0 || st.Collectors[0].LastRecorded != nil {
			t.Error("disabled probe kept running")
		}
	})
}

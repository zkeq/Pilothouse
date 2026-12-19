package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

func TestPerCollectorRetryTiming(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		a, _ := testAgent(t)
		// An invalid URL fails immediately without an external connection.
		a.Store.Write(func(st *State) error {
			st.Collectors = []*Collector{
				{ID: "slow", ProjectID: "p", Type: "http", Enabled: true, Interval: 60, Config: map[string]string{"url": ":", "retryDelays": "10,30,60"}},
				{ID: "normal", ProjectID: "p", Type: "http", Enabled: true, Interval: 60, Config: map[string]string{"url": ":"}},
			}
			return nil
		})
		start := time.Now()
		slow := a.Scheduler.schedule("slow", liveScope{})
		<-a.Scheduler.schedule("normal", liveScope{})
		if time.Since(start) != 30*time.Second {
			t.Fatal("default changed")
		}
		time.Sleep(30 * time.Second)
		if a.Scheduler.schedule("slow", liveScope{}) != slow {
			t.Fatal("overlapping retry round")
		}
		a.Store.Read(func(st *State) {
			if len(st.Alerts) != 1 || st.Alerts[0].Source != "collector:normal" {
				t.Error("alerted too soon")
			}
		})
		<-slow
		a.Store.Read(func(st *State) {
			if len(st.Alerts) != 2 || len(st.Alerts[1].FailedProbes) != 4 {
				t.Fatal("expected a single confirmed alert per collector")
			}
			for i, sec := range []int{0, 10, 40, 100} {
				if st.Alerts[1].FailedProbes[i].Sub(start) != time.Duration(sec)*time.Second {
					t.Errorf("wrong time for attempt %d", i+1)
				}
			}
		})
	})
}

func TestAgentRetryPatch(t *testing.T) {
	c := &Collector{ID: "check", ProjectID: "p", Type: "http", Interval: 60, Config: map[string]string{"url": "https://example.invalid", "header.Authorization": "saved"}}
	st := &State{Projects: []*Project{{ID: "p"}}, Collectors: []*Collector{c}}
	patch := func(delays string) (Collector, error) {
		next, _, err := proposeCollector(st, map[string]any{"id": "check", "project_id": "p", "name": "Gateway", "type": "http", "config": map[string]any{"retryDelays": delays}})
		return next, err
	}
	for _, bad := range []string{"1,2", "10,0,60", "-1,10,60", "a,b,c", "1,2,3,4"} {
		if _, err := patch(bad); err == nil {
			t.Errorf("accepted %q", bad)
		}
	}
	next, err := patch("10,30,60")
	if err != nil || next.Config["header.Authorization"] != "saved" || next.Interval != 60 || next.Config["retryDelays"] != "10,30,60" || c.Config["retryDelays"] != "" {
		t.Fatal("unsafe config patch", err)
	}
	st.Collectors[0] = &next
	reset, err := patch("")
	if err != nil || reset.Config["retryDelays"] != "" || reset.Config["url"] != c.Config["url"] {
		t.Fatal("reset failed", err)
	}
}

func TestConfirmedFailureAndRecoveryReceipts(t *testing.T) {
	a, calls := retryApp(t, func(n int32) int {
		if n <= 4 {
			return 503
		}
		return 200
	})
	events := make(chan notification, 4)
	old := scriptClient
	t.Cleanup(func() { scriptClient = old })
	scriptClient = &http.Client{Transport: channelTransport(func(req *http.Request) (*http.Response, error) {
		var ev notification
		if err := json.NewDecoder(req.Body).Decode(&ev); err != nil {
			return nil, err
		}
		events <- ev
		reply := `{"msg_id":"21000000000000001"}`
		if ev.Phase == "resolved" {
			reply = `{"msg_id":21000000000000002}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(reply))}, nil
	})}
	a.Store.Write(func(st *State) error {
		st.Channels = []*Channel{{ID: "sms", Name: "SMS", Enabled: true, MinSeverity: "info", Type: "script",
			Config: map[string]string{"endpoint": "https://api.sms.jpush.cn/v1/messages", "code": "function build(e){return {body:e}} function accept(s,d){return !!d.msg_id}"}}}
		return nil
	})
	for i, phase := range []string{"firing", "resolved"} {
		waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
		select {
		case ev := <-events:
			if ev.Phase != phase || ev.Attempts != 4 || calls.Load() != int32(4+i) {
				t.Fatalf("unexpected notification: %+v", ev)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("missing " + phase)
		}
		deadline := time.Now().Add(3 * time.Second)
		for {
			var alert Alert
			a.Store.Read(func(st *State) { alert = *st.Alerts[0] })
			if len(alert.Deliveries) == i+1 {
				row := alert.Deliveries[i]
				if len(alert.FailedProbes) != 4 || !alert.FailedProbes[3].After(alert.FailedProbes[0]) || alert.Count != 1 ||
					row.Phase != phase || row.Status != "accepted" || row.MessageID != []string{"21000000000000001", "21000000000000002"}[i] {
					t.Fatalf("incorrect timeline: %+v", alert)
				}
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("missing delivery record")
			}
			time.Sleep(time.Millisecond)
		}
		a.Store.Write(func(st *State) error { st.Collectors[0].LastRecorded = nil; return nil })
	}
}

func TestThreeFailuresThenSuccessDoesNotAlert(t *testing.T) {
	a, calls := retryApp(t, func(n int32) int {
		if n < 4 {
			return 503
		}
		return 200
	})
	waitProbe(t, a.Scheduler.schedule("check", liveScope{}))
	a.Store.Read(func(st *State) {
		if calls.Load() != 4 || len(st.Alerts) != 0 || st.Collectors[0].FailCount != 0 || st.Collectors[0].LastStatus != StatusOK {
			t.Error("last retry recovered but triggered an alert")
		}
	})
}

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

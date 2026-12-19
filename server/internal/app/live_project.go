package app

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Each delay starts after the preceding failure, not at the start of the round.
func retrySchedule(raw string, fallback time.Duration) ([probeAttempts - 1]time.Duration, bool) {
	defaults := [probeAttempts - 1]time.Duration{fallback, fallback, fallback}
	if raw == "" {
		return defaults, true
	}
	parts := strings.Split(raw, ",")
	if len(parts) != len(defaults) {
		return defaults, false
	}
	delays := defaults
	for i, part := range parts {
		seconds, err := strconv.ParseUint(strings.TrimSpace(part), 10, 32)
		if err != nil || seconds == 0 {
			return defaults, false
		}
		delays[i] = time.Duration(seconds) * time.Second
	}
	return delays, true
}

// A zero scope is the ordinary scheduler. A host view only needs probes
// powering its own health, history and container diagram.
type liveScope struct {
	projectID, serverID string
}

func (scope liveScope) includes(c *Collector) bool {
	if !c.Enabled || c.Type == "push" {
		return false
	}
	if scope.serverID != "" {
		return c.Config["serverId"] == scope.serverID && (c.Type == "server" || c.Type == "docker")
	}
	return scope.projectID == "" || c.ProjectID == scope.projectID
}

func (c *Collector) sampleDue(now time.Time) bool {
	return c.LastRecorded == nil || now.Sub(*c.LastRecorded) >= time.Duration(max(c.Interval, 15))*time.Second
}

type probeJob struct {
	done     chan struct{}
	record   atomic.Bool // Only a due scheduler tick can promote an in-flight LIVE probe.
	retrying atomic.Bool
}

// A visible page requests one pulse. No timer or interval override survives
// a disconnected client. Join the same job across tabs and scheduled ticks.
func (s *Scheduler) schedule(id string, scope liveScope) <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.snapshot(id)
	if !ok || !scope.includes(&c) {
		return nil
	}
	scheduled := scope == (liveScope{})
	if scheduled && !c.sampleDue(time.Now()) {
		return nil
	}
	if job := s.running[id]; job != nil {
		if scheduled {
			job.record.Store(true)
		} else if job.retrying.Load() {
			// Serve the last confirmed sample without waiting for retries.
			return nil
		}
		return job.done
	}
	if !scheduled && c.LastRun != nil {
		// Compare start times so a 2s docker stats probe fits a 5s cadence.
		started := c.LastRun.Add(-time.Duration(c.LastDuration) * time.Millisecond)
		if time.Since(started) < 4500*time.Millisecond {
			return nil
		}
	}
	job := &probeJob{done: make(chan struct{})}
	job.record.Store(scheduled)
	s.running[id] = job
	go func() {
		defer func() {
			s.mu.Lock()
			delete(s.running, id)
			close(job.done)
			s.mu.Unlock()
		}()
		var stale <-chan time.Time
		if !scheduled {
			timer := time.NewTimer(4 * time.Second)
			defer timer.Stop()
			stale = timer.C
		}
		s.runProbe(c, job, stale)
	}()
	return job.done
}

// Keep one job per collector across retries, but only occupy a worker
// during an actual probe. A transient outage produces no intermediate points.
func (s *Scheduler) runProbe(c Collector, job *probeJob, stale <-chan time.Time) {
	var failures []time.Time
	delays, _ := retrySchedule(c.Config["retryDelays"], s.retryDelay)
	for attempt := 1; ; attempt++ {
		select {
		case s.sem <- struct{}{}:
		case <-stale:
			return
		case <-s.app.stop:
			return
		}
		current, ok := s.snapshot(c.ID)
		if !ok || !sameProbe(c, current) {
			<-s.sem
			return
		}
		start := time.Now()
		res := s.execute(context.Background(), c)
		duration := time.Since(start)
		<-s.sem
		select {
		case <-s.app.stop:
			return
		default:
		}
		if !job.record.Load() {
			s.finishProbe(c, res, duration, liveProbe)
			return
		}
		if res.Status == StatusDown {
			failures = append(failures, start)
		}
		if res.Status != StatusDown || attempt == probeAttempts {
			res.failures = failures
			s.finishProbe(c, res, duration, scheduledProbe)
			return
		}
		job.retrying.Store(true)
		stale = nil
		select {
		case <-time.After(delays[attempt-1]):
		case <-s.app.stop:
			return
		}
	}
}

func (a *App) liveProject(w http.ResponseWriter, r *http.Request) (any, error) {
	var scope liveScope
	a.Store.Read(func(st *State) {
		if p := findProject(st, r.PathValue("id")); p != nil {
			scope.projectID = p.ID
		}
	})
	if scope.projectID == "" {
		return nil, notFound("项目不存在")
	}
	r.SetPathValue("id", scope.projectID)
	return a.livePage(w, r, scope)
}

func (a *App) liveServer(w http.ResponseWriter, r *http.Request) (any, error) {
	var scope liveScope
	a.Store.Read(func(st *State) {
		if sv := findServer(st, r.PathValue("id")); sv != nil {
			scope.serverID = sv.ID
		}
	})
	if scope.serverID == "" {
		return nil, notFound("服务器不存在")
	}
	r.SetPathValue("id", scope.serverID)
	return a.livePage(w, r, scope)
}

func (a *App) livePage(w http.ResponseWriter, r *http.Request, scope liveScope) (any, error) {
	var ids []string
	a.Store.Read(func(st *State) {
		for _, c := range st.Collectors {
			if scope.includes(c) {
				ids = append(ids, c.ID)
			}
		}
	})
	w.Header().Set("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	var jobs []<-chan struct{}
	for _, id := range ids {
		if ch := a.Scheduler.schedule(id, scope); ch != nil {
			jobs = append(jobs, ch)
		}
	}
wait:
	for _, job := range jobs {
		select {
		case <-job:
		case <-ctx.Done():
			break wait
		}
	}
	if r.Context().Err() != nil {
		return nil, nil
	}
	var data any
	var err error
	if scope.serverID != "" {
		data, err = a.serverDashboard(w, r)
	} else {
		data, err = a.handleProject(w, r)
	}
	if err != nil {
		return nil, err
	}
	now := time.Now()
	var latest time.Time
	total, fresh := 0, 0
	a.Store.Read(func(st *State) {
		for _, c := range st.Collectors {
			if !scope.includes(c) {
				continue
			}
			total++
			if c.LastRun == nil {
				continue
			}
			if c.LastRun.After(latest) {
				latest = *c.LastRun
			}
			if now.Sub(*c.LastRun) < 12*time.Second {
				fresh++
			}
		}
	})
	page := data.(map[string]any)
	page["live"] = map[string]any{"total": total, "fresh": fresh, "lastRun": latest}
	return page, nil
}

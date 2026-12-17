package app

import (
	"context"
	"net/http"
	"time"
)

// A visible page requests one pulse. No timer or interval override survives
// a disconnected client. Join the same job across tabs and scheduled ticks.
func (s *Scheduler) schedule(id, liveProject string) <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	if done := s.running[id]; done != nil {
		return done
	}
	c, ok := s.snapshot(id)
	if !ok || !c.Enabled || c.Type == "push" || (liveProject != "" && c.ProjectID != liveProject) {
		return nil
	}
	if c.LastRun != nil {
		if liveProject == "" {
			if time.Since(*c.LastRun) < time.Duration(max(c.Interval, 15))*time.Second {
				return nil
			}
		} else {
			// Compare start times so a 2s docker stats probe fits a 5s cadence.
			started := c.LastRun.Add(-time.Duration(c.LastDuration) * time.Millisecond)
			if time.Since(started) < 4500*time.Millisecond {
				return nil
			}
		}
	}
	done := make(chan struct{})
	s.running[id] = done
	go func() {
		defer func() {
			s.mu.Lock()
			delete(s.running, id)
			close(done)
			s.mu.Unlock()
		}()
		timer := time.NewTimer(4 * time.Second)
		defer timer.Stop()
		var stale <-chan time.Time
		if liveProject != "" {
			stale = timer.C
		}
		select {
		case s.sem <- struct{}{}:
			defer func() { <-s.sem }()
		case <-stale:
			return
		case <-s.app.stop:
			return
		}
		// Do not turn closing the page into a failed probe or a false alert.
		if latest, ok := s.snapshot(id); ok && latest.Enabled && latest.Type != "push" && latest.ProjectID == c.ProjectID {
			s.runSnapshot(context.Background(), latest)
		}
	}()
	return done
}

func (a *App) liveProject(w http.ResponseWriter, r *http.Request) (any, error) {
	id := r.PathValue("id")
	var ids []string
	var pid string
	a.Store.Read(func(st *State) {
		p := findProject(st, id)
		if p == nil {
			return
		}
		pid = p.ID
		for _, c := range st.Collectors {
			if c.ProjectID == pid && c.Enabled && c.Type != "push" {
				ids = append(ids, c.ID)
			}
		}
	})
	if pid == "" {
		return nil, notFound("项目不存在")
	}
	w.Header().Set("Cache-Control", "no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 4*time.Second)
	defer cancel()
	var jobs []<-chan struct{}
	for _, id := range ids {
		if ch := a.Scheduler.schedule(id, pid); ch != nil {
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
	r.SetPathValue("id", pid)
	data, err := a.handleProject(w, r)
	if err != nil {
		return nil, err
	}
	project := data.(map[string]any)
	now := time.Now()
	var latest time.Time
	total, fresh := 0, 0
	for _, c := range project["collectors"].([]*Collector) {
		if !c.Enabled || c.Type == "push" {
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
	project["live"] = map[string]any{"total": total, "fresh": fresh, "lastRun": latest}
	return project, nil
}

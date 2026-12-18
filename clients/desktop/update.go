package main

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

type UpdateState struct {
	Phase    string `json:"phase"`
	Version  string `json:"version"`
	Notes    string `json:"notes"`
	Received int64  `json:"received"`
	Total    int64  `json:"total"`
}

// Keep the checked update (and its signature) in the host. A page can ask for
// a transition, never supply an archive, a target path or a manifest.
type updateManager struct {
	sync.Mutex
	state   UpdateState
	release *mygo.Update
	cancel  context.CancelFunc
}

var updates updateManager

func (Client) Update(action string) UpdateState {
	return updates.command(action)
}

func (m *updateManager) command(action string) UpdateState {
	m.Lock()
	defer m.Unlock()
	switch m.state.Phase {
	case "ready":
		if action == "install" {
			mygo.App.Relaunch()
		}
	case "downloading", "checking":
		if action == "cancel" {
			m.state.Phase = "cancelling"
			m.cancel()
		}
	case "cancelling", "verifying":
		// Wait for the worker. In particular, never interrupt the atomic swap.
	default:
		switch action {
		case "check":
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			m.state, m.release, m.cancel = UpdateState{Phase: "checking"}, nil, cancel
			go m.check(ctx, cancel)
		case "download":
			if m.release == nil || m.state.Phase != "available" {
				break
			}
			ctx, cancel := context.WithCancel(context.Background())
			m.cancel = cancel
			m.state.Phase = "downloading"
			go m.install(ctx, cancel, m.release)
		}
	}
	return m.state
}

func (m *updateManager) check(ctx context.Context, cancel context.CancelFunc) {
	defer cancel()
	release, err := mygo.Updater.Check(ctx)
	m.Lock()
	defer m.Unlock()
	switch {
	case m.state.Phase == "cancelling":
		m.state.Phase = "cancelled"
	case errors.Is(err, mygo.ErrUpdatesDisabled):
		m.state.Phase = "disabled"
	case err != nil:
		m.state.Phase = "failed"
	case release == nil:
		m.state.Phase = "current"
	default:
		m.release = release
		m.state = UpdateState{Phase: "available", Version: release.Version, Notes: release.Notes}
	}
}

func (m *updateManager) install(ctx context.Context, cancel context.CancelFunc, release *mygo.Update) {
	defer cancel()
	err := release.Install(ctx, func(n, total int64) {
		m.Lock()
		defer m.Unlock()
		if m.state.Phase == "downloading" {
			m.state.Received, m.state.Total = n, total
			if total > 0 && n >= total {
				m.state.Phase = "verifying"
			}
		}
	})
	m.Lock()
	defer m.Unlock()
	switch {
	case err == nil:
		m.state.Phase = "ready"
	case ctx.Err() != nil:
		m.state.Phase = "cancelled"
	default:
		m.state.Phase = "failed"
	}
}

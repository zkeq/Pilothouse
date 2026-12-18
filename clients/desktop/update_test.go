package main

import (
	"context"
	"testing"

	"github.com/egoist/mygo"
)

func TestUpdateRequiresExplicitDownload(t *testing.T) {
	m := updateManager{state: UpdateState{Phase: "available", Version: "1.2.3"}, release: &mygo.Update{}}
	for _, action := range []string{"status", "install", "cancel", "other"} {
		if s := m.command(action); s.Phase != "available" || s.Version != "1.2.3" || m.cancel != nil {
			t.Fatalf("unexpected transition for %s: %+v", action, s)
		}
	}
	for _, phase := range []string{"current", "disabled", "failed", "cancelled"} {
		m.state.Phase = phase
		if s := m.command("download"); s.Phase != phase {
			t.Fatalf("download accepted from %s", phase)
		}
	}
}

func TestInFlightUpdateIsExclusive(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	m := updateManager{state: UpdateState{Phase: "downloading", Received: 50, Total: 100}, cancel: cancel}
	for _, action := range []string{"check", "download", "status", "install"} {
		s := m.command(action)
		if s.Phase != "downloading" || s.Received != 50 || s.Total != 100 {
			t.Fatalf("lost download progress on %s", action)
		}
	}
	if m.command("cancel").Phase != "cancelling" || ctx.Err() == nil || m.command("check").Phase != "cancelling" {
		t.Fatal("cancellation should stop the worker before another check")
	}
	m.state.Phase = "verifying"
	if m.command("cancel").Phase != "verifying" {
		t.Fatal("interrupted installation")
	}
}

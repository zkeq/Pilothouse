package app

import (
	"testing"
	"time"
)

func TestIdleOmpLifecycle(t *testing.T) {
	m := NewAgentManager(nil)
	now := time.Now()
	for _, id := range []string{"active", "waiting", "old", "warm", "next", "builtin"} {
		m.live[id] = &liveSession{id: id, lastUsed: now.Add(-5 * time.Minute), omp: &ompProc{}}
	}
	m.live["active"].busy = true
	m.live["waiting"].waiters = map[string]chan any{"approval": make(chan any)}
	m.live["warm"].lastUsed = now.Add(-time.Minute)
	next := m.live["next"]
	next.lastUsed = now
	builtin := m.live["builtin"]
	builtin.omp = nil
	builtin.history = []map[string]any{{"role": "user"}}

	m.releaseIdleOmp(nil, now)
	if m.live["old"].omp != nil || m.live["warm"].omp == nil {
		t.Fatal("idle sweep must release only expired processes")
	}
	m.releaseIdleOmp(next, now)
	if m.live["warm"].omp != nil {
		t.Fatal("switching conversations retained an idle process")
	}
	for _, id := range []string{"active", "waiting", "next"} {
		if m.live[id].omp == nil {
			t.Fatalf("released protected session %s", id)
		}
	}
	if len(m.live) != 6 || len(builtin.history) != 1 {
		t.Fatal("reclaiming a process should preserve the session and history")
	}
}

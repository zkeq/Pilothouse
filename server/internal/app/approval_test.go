package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testIngest = "ing_unit_test_secret"

func testAgent(t *testing.T) (*App, *liveSession) {
	t.Helper()
	a, err := NewApp(t.TempDir(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if err := a.Store.Write(func(s *State) error {
		s.Projects = []*Project{{ID: "p", Name: "Project", IngestToken: testIngest, Memory: "secret: " + testIngest}}
		s.Settings.ModelAPIKey = "unit-test-model-key"
		s.Actions = []*Action{{ID: "act", ProjectID: "p", Name: "inspect", Target: "local", Command: "echo review-me"}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	session, err := a.Agents.CreateSession("p", "test")
	if err != nil {
		t.Fatal(err)
	}
	ls, err := a.Agents.get(session.ID)
	if err != nil {
		t.Fatal(err)
	}
	return a, ls
}

func TestIngestSecretStaysOutOfAgent(t *testing.T) {
	a, ls := testAgent(t)
	msg := strings.Join([]string{testIngest, a.Store.Token(), "unit-test-model-key"}, " ")
	body, _ := json.Marshal(Task{Name: "report", ExternalID: "job", Status: "running", Message: msg})
	req := httptest.NewRequest("POST", "/api/ingest/p/tasks", strings.NewReader(string(body)))
	req.Header.Set("Authorization", "Bearer "+testIngest)
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("ingest: %v %s", w.Code, w.Body.String())
	}
	overview, err := a.handleOverview(nil, nil)
	if err != nil || strings.Contains(toJSON(overview), testIngest) {
		t.Fatal("overview should not include ingest credentials")
	}
	for _, tool := range []string{"ph_tasks", "ph_overview", "ph_memory"} {
		out, err := a.Agents.ExecTool(t.Context(), ls, tool, map[string]any{"project_id": "p", "op": "get"})
		if err != nil {
			t.Fatal(err)
		}
		if tool == "ph_tasks" && (!strings.Contains(out, "$PILOTHOUSE_INGEST_TOKEN") || !strings.Contains(out, "report")) {
			t.Fatal("task or placeholder missing")
		}
		for _, secret := range strings.Fields(msg) {
			if strings.Contains(out, secret) || strings.Contains(a.Agents.systemPrompt(ls), secret) {
				t.Fatalf("credential exposed through %s", tool)
			}
		}
	}
}

func TestApprovalPolicy(t *testing.T) {
	a, ls := testAgent(t)
	if err := a.Store.Write(func(s *State) error {
		s.Settings.Engine = "omp"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if a.publicSettings()["approvalMode"] != "yolo" {
		t.Fatal("new oh-my-pi installations should auto-execute")
	}
	ls.engine = "omp"
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	if err := a.Agents.approve(ctx, ls, "ph_run_action", nil, ""); err != nil {
		t.Fatal(err)
	}
	ls.engine = "builtin"
	if engineApproval(engineDefaultApproval, "builtin") != "always-ask" {
		t.Fatal("fallback engine inherited oh-my-pi permissions")
	}
	r := httptest.NewRequest("PATCH", "/api/settings", strings.NewReader(`{"approvalMode":"invalid"}`))
	r.Header.Set("Authorization", "Bearer "+a.Store.Token())
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, r)
	if w.Code != 400 {
		t.Fatalf("invalid approval setting: %v", w.Code)
	}
	for _, tc := range []struct {
		mode, tool string
		want       bool
	}{
		{"", "bash", true}, {"bad", "ph_run_action", true}, {"always-ask", "ph_tasks", false},
		{"always-ask", "ph_server_discover", true}, {"write", "ph_server_discover", false},
		{"write", "bash", true}, {"write", "ph_run_collector", true}, {"write", "ph_upsert_project", true},
		{"write", "ph_memory", true}, {"yolo", "bash", false},
	} {
		if needsApproval(approvalMode(tc.mode), tc.tool, nil) != tc.want {
			t.Errorf("mode %q, %s", tc.mode, tc.tool)
		}
	}
}

func TestApprovalSurvivesReload(t *testing.T) {
	for _, mode := range []string{engineDefaultApproval, "always-ask", "write", "yolo", "", "invalid"} {
		t.Run(mode, func(t *testing.T) {
			s, err := OpenStore(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			if err := s.Write(func(st *State) error {
				st.Settings.ApprovalMode = mode
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			if err := s.Flush(); err != nil {
				t.Fatal(err)
			}
			reloaded, err := OpenStore(s.Dir())
			if err != nil {
				t.Fatal(err)
			}
			want := mode
			if mode == "" || mode == "invalid" {
				want = "always-ask"
			}
			reloaded.Read(func(st *State) {
				if st.Settings.ApprovalMode != want {
					t.Errorf("got %q, want %q", st.Settings.ApprovalMode, want)
				}
			})
		})
	}
}

// Wait on the real session stream so an immediate answer also tests registration order.
func review(t *testing.T, a *App, ls *liveSession, detail string, answer any, run func(context.Context) error) error {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	topic := a.Agents.topic(ls.id)
	events := a.Hub().Subscribe(topic)
	defer a.Hub().Unsubscribe(topic, events)
	done := make(chan error, 1)
	go func() { done <- run(ctx) }()
	for {
		select {
		case ev := <-events:
			item, ok := ev.Data.(ChatItem)
			if !ok || item.Ask == nil || item.Ask.Answered {
				continue
			}
			q := item.Ask
			if q.Kind != "confirm" || len(q.Questions) != 1 || !strings.Contains(q.Questions[0].Question, detail) {
				t.Fatal("incomplete review card")
			}
			a.Store.Read(func(s *State) {
				if len(s.Collectors) != 0 || s.Actions[0].LastRun != nil {
					t.Error("changed state before approval")
				}
			})
			if answer == nil {
				a.Agents.Abort(ls.id)
			} else if err := a.Agents.Answer(ls.id, q.RequestID, answer); err != nil {
				t.Fatal(err)
			}
			select {
			case err := <-done:
				return err
			case <-ctx.Done():
				t.Fatal("review did not complete")
			}
		case err := <-done:
			t.Fatalf("operation finished without approval: %v", err)
		case <-ctx.Done():
			t.Fatal("approval not requested")
		}
	}
}

func TestCollectorReview(t *testing.T) {
	for _, tc := range []struct {
		name   string
		answer any
		allow  bool
	}{
		{"reject", map[string]any{"q1": []any{"取消"}}, false},
		{"abort", nil, false},
		{"free text", "确认", false},
		{"conflicting", map[string]any{"q1": []any{"取消", "确认"}}, false},
		{"approve", map[string]any{"q1": []any{"确认"}}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a, ls := testAgent(t)
			err := review(t, a, ls, "push", tc.answer, func(ctx context.Context) error {
				_, err := a.Agents.ExecTool(ctx, ls, "ph_upsert_collector", map[string]any{"project_id": "p", "name": "demo", "type": "push"})
				return err
			})
			if (err == nil) != tc.allow {
				t.Fatalf("unexpected result: %v", err)
			}
			a.Store.Read(func(s *State) {
				if (len(s.Collectors) == 1) != tc.allow {
					t.Error("unexpected saved collector")
				}
			})
		})
	}
}

func TestStoredActionDenied(t *testing.T) {
	a, ls := testAgent(t)
	err := review(t, a, ls, "echo review-me", map[string]any{"q1": []any{"取消"}}, func(ctx context.Context) error {
		_, err := a.Agents.ExecTool(ctx, ls, "ph_run_action", map[string]any{"id": "act"})
		return err
	})
	if err == nil {
		t.Fatal("denied action succeeded")
	}
	a.Store.Read(func(s *State) {
		if s.Actions[0].LastRun != nil {
			t.Error("action ran despite denial")
		}
	})
}

func TestBuiltinRequestsApproval(t *testing.T) {
	a, ls := testAgent(t)
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if strings.Contains(string(body), testIngest) {
			t.Error("secret in model request")
		}
		if strings.Contains(string(body), `"role":"tool"`) {
			if !strings.Contains(string(body), "用户未批准") {
				t.Error("denial not reported to model")
			}
			io.WriteString(w, `{"choices":[{"message":{"content":"ok"}}]}`)
		} else {
			io.WriteString(w, `{"choices":[{"message":{"tool_calls":[{"id":"test","type":"function","function":{"name":"bash","arguments":"{\"command\":\"echo review-me\"}"}}]}}]}`)
		}
	}))
	defer mock.Close()
	err := review(t, a, ls, "echo review-me", map[string]any{"q1": []any{"取消"}}, func(ctx context.Context) error {
		return a.Agents.runBuiltin(ctx, ls, Settings{Model: "test", ModelBaseURL: mock.URL}, "test")
	})
	if err != nil {
		t.Fatal(err)
	}
}

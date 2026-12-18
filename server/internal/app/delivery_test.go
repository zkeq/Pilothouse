package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDeliveryHandoff(t *testing.T) {
	a, ls := testAgent(t)
	now := time.Now().UTC().Truncate(time.Second)
	if err := a.Store.Write(func(s *State) error {
		s.Alerts = []*Alert{{ID: "alert", ProjectID: "p", Severity: "critical", Title: "Failed", Message: "timeout " + testIngest, CreatedAt: now.Add(-2 * time.Hour)}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	post := func(body string, code int) string {
		return topologyRequest(t, a, "POST", "/api/projects/p/delivery", body, code)
	}
	post(`{"op":"bind","repo":{"name":"api","url":"https://user:pass@git.example.com/repo"}}`, 400)
	raw := post(`{"op":"bind","repo":{"name":"api","url":"https://git.example.com/repo"}}`, 200)
	var repo Repository
	if json.Unmarshal([]byte(raw), &repo) != nil || repo.ID == "" {
		t.Fatal(raw)
	}
	report := func(sha, status string, hours int) string {
		body := fmt.Sprintf(`{"repoId":%q,"sha":%q,"status":%q,"runId":%q,"at":%q}`, repo.ID, sha, status, sha, now.Add(-time.Duration(hours)*time.Hour).Format(time.RFC3339))
		req := httptest.NewRequest("POST", "/api/ingest/p/deployments", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+testIngest)
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, req)
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
		return w.Body.String()
	}
	report("abcdef1", "success", 1)
	report("abcdef2", "failed", 3)
	if report("abcdef3", "success", 4) != report("abcdef3", "success", 4) {
		t.Fatal("duplicate run")
	}
	a.observeHead("p", repo, "abcdef4", "main", "")
	args := map[string]any{"op": "issue", "project_id": "p", "ticket": map[string]any{"repoId": repo.ID, "alertId": "alert", "suggestion": strings.Repeat("复现", 1000)}}
	raw, err := a.deliveryAgent(context.Background(), ls, args)
	var card struct{ TicketID, Prompt string }
	if err != nil || json.Unmarshal([]byte(toolTranscript("ph_delivery", raw)), &card) != nil || card.TicketID == "" || !strings.Contains(card.Prompt, "abcdef3") || strings.Contains(card.Prompt, testIngest) || strings.Contains(card.Prompt, "abcdef1") {
		t.Fatal("bad ticket snapshot or transcript", err)
	}
	args["project_id"] = "other"
	if _, err = a.deliveryAgent(context.Background(), ls, args); err == nil {
		t.Fatal("cross project")
	}
	post(`{"op":"update","id":"`+card.TicketID+`","ticket":{"status":"resolved"}}`, 400)
	post(`{"op":"update","id":"`+card.TicketID+`","ticket":{"status":"resolved","resolution":"verified"}}`, 200)
	post(`{"op":"unbind","id":"`+repo.ID+`"}`, 200)
	var d Delivery
	if json.Unmarshal([]byte(post(`{"op":"list"}`, 200)), &d) != nil || len(d.Releases) != 4 || len(d.Repos) != 0 || len(d.Tickets) != 1 || d.Tickets[0].Prompt != card.Prompt || d.Tickets[0].Status != "resolved" {
		t.Fatal("lost history")
	}
	for _, scope := range []string{"ops", "panel"} {
		_, token := issueExternal(t, a, scope)
		code := 200
		if scope == "panel" {
			code = 403
		}
		externalRequest(t, a, token, "POST", externalBase+"/tools/ph_delivery", `{"op":"list","project_id":"p"}`, code)
	}
}

func TestDeliverySource(t *testing.T) {
	repo := Repository{Directory: "/repo"}
	for _, q := range []deliveryRequest{{File: "../app.go"}, {File: "/app.go"}, {File: ".env"}, {File: "secrets.py"}, {File: "a/.git/config.go"}, {Base: "--help"}, {Revision: "HEAD;echo x"}} {
		if _, err := sourceCommand(repo, q); err == nil {
			t.Fatal(q)
		}
	}
	for _, name := range []string{"bash", "git"} {
		if _, err := exec.LookPath(name); err != nil {
			t.Skip(name + " unavailable")
		}
	}
	dir := t.TempDir()
	run := func(name string, args ...string) string {
		c := exec.Command(name, args...)
		c.Dir = dir
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatalf("%s %s %v", name, out, err)
		}
		return string(out)
	}
	run("git", "init")
	write := func(s string) {
		if err := os.WriteFile(filepath.Join(dir, "app.go"), []byte(s+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	commit := func() {
		run("git", "add", "app.go")
		run("git", "-c", "user.name=test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "commit", "-m", "test")
	}
	write("before")
	commit()
	base := strings.TrimSpace(run("git", "rev-parse", "HEAD"))
	write("after")
	commit()
	write("dirty")
	for _, test := range []struct {
		q    deliveryRequest
		want string
	}{{deliveryRequest{Files: "*"}, "app.go"}, {deliveryRequest{}, "app.go"}, {deliveryRequest{File: "app.go"}, "after"}, {deliveryRequest{Base: base, File: "app.go"}, "-before"}, {deliveryRequest{Revision: base, File: "app.go"}, "before"}} {
		cmd, err := sourceCommand(repo, test.q)
		if err != nil {
			t.Fatal(err)
		}
		out := run("bash", "-c", strings.Replace(cmd, shellQuote(repo.Directory), "'.'", 1))
		if !strings.Contains(out, test.want) || strings.Contains(out, "dirty") {
			t.Fatal(out)
		}
	}
	if !strings.Contains(run("git", "diff"), "+dirty") {
		t.Fatal("worktree changed")
	}
}

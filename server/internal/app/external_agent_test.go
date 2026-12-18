package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const keyRoute = "/api/external-agent/keys"

func externalRequest(t *testing.T, a *App, token, method, path, body string, code int) string {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, req)
	if w.Code != code {
		t.Fatalf("%s %s: got %d, want %d", method, path, w.Code, code)
	}
	if code == http.StatusOK && w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("missing no-store")
	}
	return w.Body.String()
}

func issueExternal(t *testing.T, a *App, scope string, grants ...string) (externalKey, string) {
	t.Helper()
	admin := a.Store.Token()
	body, _ := json.Marshal(map[string]any{"name": "test", "scope": scope, "credentials": grants})
	data := externalRequest(t, a, admin, "POST", keyRoute, string(body), 200)
	var k externalKey
	if json.Unmarshal([]byte(data), &k) != nil || k.ID == "" || k.ExpiresAt.Sub(k.CreatedAt) != 30*24*time.Hour {
		t.Fatal("invalid lifetime or id")
	}
	data = externalRequest(t, a, admin, "POST", keyRoute+"/"+k.ID+"/reveal", "", 200)
	var r struct{ Token string }
	if json.Unmarshal([]byte(data), &r) != nil || !strings.HasPrefix(r.Token, "pha_") {
		t.Fatal("missing key")
	}
	return k, r.Token
}

func TestExternalKeyLifecycle(t *testing.T) {
	a, _ := testAgent(t)
	var grant string
	a.Store.Read(func(s *State) { grant = s.shareableCredentials()[0].ID })
	k, tok := issueExternal(t, a, "panel", grant)
	admin := a.Store.Token()
	data := externalRequest(t, a, admin, "GET", keyRoute, "", 200)
	if strings.Contains(data, tok) || strings.Contains(data, testIngest) || strings.Contains(data, "unit-test-model-key") {
		t.Fatal("secret in key listing")
	}
	reopened, err := NewApp(a.Store.Dir(), "test")
	if err != nil {
		t.Fatal(err)
	}
	a = reopened
	if !strings.Contains(externalRequest(t, a, admin, "POST", keyRoute+"/"+k.ID+"/reveal", "", 200), tok) {
		t.Fatal("key lost after restart")
	}
	externalRequest(t, a, tok, "GET", keyRoute, "", 401)
	externalRequest(t, a, tok, "POST", keyRoute+"/"+k.ID+"/reveal", "", 401)
	externalRequest(t, a, admin, "GET", externalBase+"/schema", "", 401)
	externalRequest(t, a, tok+"x", "GET", externalBase+"/overview", "", 401)
	externalRequest(t, a, "", "GET", externalBase+"/schema?token="+tok, "", 401)
	data = externalRequest(t, a, tok, "GET", externalBase+"/credentials", "", 200)
	if !strings.Contains(data, grant) || strings.Contains(data, testIngest) || strings.Contains(data, "model") {
		t.Fatal("bad credential inventory")
	}
	if !strings.Contains(externalRequest(t, a, tok, "GET", externalBase+"/credentials/"+grant, "", 200), testIngest) {
		t.Fatal("grant missing")
	}
	a.Store.Write(func(s *State) error { s.Projects[0].IngestToken = NewSecret("ing_"); return nil })
	externalRequest(t, a, tok, "GET", externalBase+"/credentials/"+grant, "", 404)
	externalRequest(t, a, admin, "DELETE", keyRoute+"/"+k.ID, "", 200)
	externalRequest(t, a, tok, "GET", externalBase+"/schema", "", 401)
	k, tok = issueExternal(t, a, "ops")
	a.Store.Write(func(s *State) error {
		s.ExternalKeys[0].ExpiresAt = time.Now().Add(-time.Second)
		tok = s.ExternalKeys[0].bearer(s.Token)
		return nil
	})
	externalRequest(t, a, tok, "GET", externalBase+"/schema", "", 401)
	externalRequest(t, a, admin, "POST", keyRoute+"/"+k.ID+"/reveal", "", 404)
	_, tok = issueExternal(t, a, "ops")
	a.Store.ResetToken()
	externalRequest(t, a, tok, "GET", externalBase+"/schema", "", 401)
}

func TestExternalAgentsCanMaintainBoards(t *testing.T) {
	a, _ := testAgent(t)
	_, panel := issueExternal(t, a, "panel")
	_, ops := issueExternal(t, a, "ops")
	base := externalBase + "/tools/"
	schema := externalRequest(t, a, panel, "GET", externalBase+"/schema", "", 200)
	if strings.Contains(schema, "ph_server_exec") || !strings.Contains(schema, "ph_upsert_widget") {
		t.Fatal("wrong panel catalog")
	}
	schema = externalRequest(t, a, ops, "GET", externalBase+"/schema", "", 200)
	if !strings.Contains(schema, "ph_monitor_resource") || strings.Contains(schema, "ph_request_server") {
		t.Fatal("wrong ops catalog")
	}
	for _, tool := range []string{"ph_server_exec", "ph_upsert_action", "ph_memory", "ph_upsert_collector", "ph_request_server", "ph_notify"} {
		externalRequest(t, a, panel, "POST", base+tool, "{}", 403)
	}
	externalRequest(t, a, panel, "POST", base+"ph_delete", `{"entity":"project","id":"p"}`, 400)
	externalRequest(t, a, panel, "POST", base+"ph_upsert_project", `{"name":"  "}`, 400)
	externalRequest(t, a, panel, "POST", base+"ph_upsert_project", `{"name":"test","tags":"error"}`, 400)
	externalRequest(t, a, panel, "POST", base+"ph_upsert_resource", `{"name":"bad","kind":"container","project_ids":["unknown"]}`, 400)
	call := func(token, name, body string) map[string]any {
		t.Helper()
		data := externalRequest(t, a, token, "POST", base+name, body, 200)
		var resp struct{ Result map[string]any }
		if json.Unmarshal([]byte(data), &resp) != nil || resp.Result["id"] == nil {
			t.Fatalf("missing result id: %s", name)
		}
		return resp.Result
	}
	project := call(panel, "ph_upsert_project", `{"name":"test-dashboard"}`)
	pid := project["id"].(string)
	resource := call(panel, "ph_upsert_resource", fmt.Sprintf(`{"name":"test-db","project_ids":[%q],"kind":"database","server_id":"local"}`, pid))
	externalRequest(t, a, panel, "POST", base+"ph_set_topology", fmt.Sprintf(`{"project_id":%q,"groups":[{"name":"db","resource_ids":[%q]}],"links":[]}`, pid, resource["id"]), 200)
	call(ops, "ph_upsert_collector", fmt.Sprintf(`{"name":"ram","project_id":%q,"type":"push"}`, pid))
	externalRequest(t, a, ops, "POST", base+"ph_push_metrics", fmt.Sprintf(`{"project_id":%q,"metrics":{"mem_mb":126}}`, pid), 200)
	widget := call(panel, "ph_upsert_widget", fmt.Sprintf(`{"project_id":%q,"title":"RAM","type":"chart","config":{"series":[{"metric":"mem_mb"}]}}`, pid))
	wid := widget["id"].(string)
	call(panel, "ph_upsert_widget", fmt.Sprintf(`{"id":%q,"project_id":%q,"title":"RAM2","type":"chart","pinned":true}`, wid, pid))
	board := externalRequest(t, a, panel, "GET", externalBase+"/boards/"+pid, "", 200)
	if !strings.Contains(board, "RAM2") || !strings.Contains(board, "126") || strings.Count(board, wid) != 1 {
		t.Fatal("chart update lost data")
	}
	externalRequest(t, a, panel, "POST", base+"ph_delete", fmt.Sprintf(`{"entity":"widget","id":%q}`, wid), 200)
	if strings.Contains(externalRequest(t, a, panel, "GET", externalBase+"/boards/"+pid, "", 200), wid) {
		t.Fatal("widget still present")
	}
	data := externalRequest(t, a, ops, "GET", externalBase+"/overview?project_id=p", "", 200)
	if strings.Contains(data, testIngest) {
		t.Fatal("leaked ingest key in overview")
	}
	a.Store.Read(func(s *State) {
		if len(s.Resources) != 1 || len(s.Sessions) != 1 || s.Settings.ApprovalMode != engineDefaultApproval {
			t.Fatal("unexpected side effect")
		}
	})
}

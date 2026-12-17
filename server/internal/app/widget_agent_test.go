package app

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestAgentViewWorkflow(t *testing.T) {
	a, ls := testAgent(t)
	_, panel := issueExternal(t, a, "panel")
	_, ops := issueExternal(t, a, "ops")
	call := func(token, name string, args map[string]any, code int) map[string]any {
		t.Helper()
		raw := externalRequest(t, a, token, "POST", externalBase+"/tools/"+name, toJSON(args), code)
		if code != 200 {
			return nil
		}
		var out struct{ Result map[string]any }
		if err := json.Unmarshal([]byte(raw), &out); err != nil || out.Result == nil {
			t.Fatal(raw)
		}
		return out.Result
	}
	call(ops, "ph_upsert_collector", map[string]any{"project_id": "p", "name": "Stars", "type": "push"}, 200)
	externalRequest(t, a, ops, "POST", externalBase+"/tools/ph_push_metrics", `{"project_id":"p","metrics":{"github.stars":42}}`, 200)
	chart := call(panel, "ph_upsert_widget", map[string]any{
		"project_id": "p", "type": "stat", "title": "Stars", "order": 4, "pinned": true,
		"config": map[string]any{"metric": "github.stars", "unit": "个", "view": map[string]any{"columns": 5}},
	}, 200)
	id := chart["id"]
	if got, err := a.Agents.ExecTool(context.Background(), ls, "ph_get_widget", map[string]any{"project_id": "p", "id": id}); err != nil || !strings.Contains(got, "github.stars") {
		t.Fatalf("built-in read: %v %s", err, got)
	}
	call(panel, "ph_get_widget", map[string]any{"project_id": "overview", "id": id}, 400)
	code := "function Widget({ctx}) {return <strong>{ctx.widget.value}</strong>}"
	args := map[string]any{"project_id": "p", "id": id, "expected_updated_at": chart["updatedAt"], "view": map[string]any{
		"code": code, "mobileColumns": 2, "inputs": []any{map[string]any{"metric": "github.stars"}},
	}}
	preview := call(panel, "ph_preview_widget", args, 200)
	if aNum(aMap(preview, "data"), "value", 0) != 42 || !aHas(aMap(preview, "data"), "inputs") {
		t.Fatal("missing data bindings")
	}
	saved := call(panel, "ph_update_widget_view", args, 200)
	view := aMap(aMap(saved, "config"), "view")
	if saved["id"] != id || saved["pinned"] != true || aNum(saved, "order", 0) != 4 || aNum(view, "columns", 0) != 5 || aStr(view, "code") != code {
		t.Fatal("partial update lost configuration")
	}
	call(panel, "ph_update_widget_view", args, 400)
	args["expected_updated_at"] = saved["updatedAt"]
	args["view"] = map[string]any{"columns": 13}
	call(panel, "ph_update_widget_view", args, 400)
	args["view"] = map[string]any{}
	args["reset"] = true
	reset := call(panel, "ph_update_widget_view", args, 200)
	cfg := aMap(reset, "config")
	if len(aMap(cfg, "view")) != 0 || aStr(cfg, "metric") != "github.stars" {
		t.Fatal("did not restore original widget")
	}
	if needsApproval("write", "ph_preview_widget", args) || !needsApproval("write", "ph_update_widget_view", args) {
		t.Fatal("wrong approval boundary")
	}
}

func TestAgentHomeChartConfiguration(t *testing.T) {
	a, ls := testAgent(t)
	w, err := a.saveWidget(map[string]any{"project_id": "overview", "type": "chart", "title": "Traffic", "config": map[string]any{"series": []any{
		map[string]any{"project": "p", "metric": "cdn.requests", "kind": "bar", "stack": "a", "color": "#123456"},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := a.Store.Write(func(s *State) error { s.Settings.ApprovalMode = "yolo"; return nil }); err != nil {
		t.Fatal(err)
	}
	out, err := a.Agents.ExecTool(context.Background(), ls, "ph_update_widget_view", map[string]any{"project_id": "overview", "id": w.ID, "view": map[string]any{"columns": 8}})
	if err != nil || !strings.Contains(out, "columns") {
		t.Fatal(err)
	}
	got := a.Board("")
	if len(got) != 1 || cfgNum(aMap(got[0].Config, "view"), "columns", 0) != 8 {
		t.Fatal("home view not saved")
	}
	series := got[0].Data["series"].([]map[string]any)[0]
	if series["kind"] != "bar" || series["stack"] != "a" || series["color"] != "#123456" {
		t.Fatal("series style dropped")
	}
}

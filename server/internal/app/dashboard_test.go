package app

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestSessionTurnPagesAndEdits(t *testing.T) {
	a, ls := testAgent(t)
	url := "/api/agent/sessions/" + ls.id
	for i := 0; i < 13; i++ {
		for j, role := range []string{"user", "assistant", "tool", "tool", "assistant"} {
			a.Agents.pushItem(ls, ChatItem{ID: fmt.Sprintf("%d-%d", i, j), Role: role, Text: "sample"})
		}
	}
	read := func(q string, n int, first string, more bool) {
		t.Helper()
		var got struct {
			Session AgentSession
			HasMore bool
		}
		if json.Unmarshal([]byte(topologyRequest(t, a, "GET", url+q, "", 200)), &got) != nil || len(got.Session.Items) != n || got.Session.Items[0].ID != first || got.HasMore != more {
			t.Fatalf("bad page %s length=%d more=%v", q, len(got.Session.Items), got.HasMore)
		}
	}
	read("", 30, "7-0", true)
	a.Agents.pushItem(ls, ChatItem{ID: "14-0", Role: "user"})
	a.Agents.setBusy(ls, true)
	read("?turns=6", 31, "7-0", true)
	read("?turns=6&before=7-0", 30, "1-0", true)
	read("?turns=6&before=1-0", 5, "0-0", false)
	topologyRequest(t, a, "PATCH", url, `{"title":" "}`, 400)
	topologyRequest(t, a, "PATCH", url, `{"title":" 新标题 "}`, 200)
	if !strings.Contains(topologyRequest(t, a, "GET", "/api/agent/sessions?project=p&q=新标题", "", 200), "新标题") {
		t.Fatal("rename missing")
	}
	topologyRequest(t, a, "DELETE", url, "", 200)
	topologyRequest(t, a, "GET", url, "", 404)
	if _, err := a.Agents.get(ls.id); err == nil {
		t.Fatal("deleted session still active")
	}
}

func TestAgentUsesAggregateHealthAndAllOpenAlerts(t *testing.T) {
	a, ls := testAgent(t)
	now := time.Now()
	vals := map[string]float64{"disk_pct": 52.4, "disk_all_pct": 52.4, "disk_root_pct": 86.8, "disk_max_pct": 86.8, "mem_pct": 68.6}
	if err := a.Store.Write(func(s *State) error {
		s.Collectors = []*Collector{
			{ID: "host", ProjectID: "p", MetricPrefix: "srv.", Type: "server", Enabled: true, LastRun: &now, LastValues: vals, LastStatus: StatusOK, LastData: map[string]any{"disks": []diskUsage{{Pct: 86.8}, {Pct: 17.3}}}},
			{ID: "old", ProjectID: "p", Type: "server", LastStatus: StatusWarn},
		}
		s.ProbeLogs = map[string][]ProbeLog{"host": {{At: now.Add(-time.Hour), Status: StatusWarn}}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	a.Store.Metrics.Add("p", "srv.disk_pct", now.Add(-time.Hour), 86.8)
	a.Store.Metrics.Add("p", "srv.disk_all_pct", now, 52.4)
	call := func(name string, args map[string]any) map[string]any {
		t.Helper()
		out, err := a.Agents.ExecTool(t.Context(), ls, name, args)
		var v map[string]any
		if err != nil || json.Unmarshal([]byte(out), &v) != nil {
			t.Fatalf("invalid %s %v", name, err)
		}
		return v
	}
	overview := func() map[string]any {
		return call("ph_overview", map[string]any{"project_id": "p"})["activeHealth"].(map[string]any)
	}
	view := overview()
	servers := view["servers"].([]any)
	if view["status"] != StatusOK || view["openAlerts"] != float64(0) || len(servers) != 1 {
		t.Fatal(view)
	}
	history := call("ph_get_monitor_history", map[string]any{"collector_id": "host"})
	for _, v := range []any{servers[0], history["activeHealth"]} {
		h := v.(map[string]any)
		st := h["storage"].(map[string]any)
		if h["status"] != StatusOK || st["warning"] != false || st["pct"] != 52.4 || len(h["diskDetails"].([]any)) != 2 {
			t.Fatal(h)
		}
	}
	if len(history["logs"].([]any)) != 1 {
		t.Fatal("historical warning lost")
	}
	if call("ph_query_metrics", map[string]any{"project_id": "p", "metric": "srv.disk_pct"})["max"] != 52.4 {
		t.Fatal("mixed root with aggregate")
	}
	a.Store.Write(func(s *State) error {
		s.Alerts = []*Alert{{ID: "active", ProjectID: "p", Status: "firing", Severity: "critical"}, {ID: "ignored", ProjectID: "other", Status: "firing"}}
		for i := 0; i < 51; i++ {
			s.Alerts = append(s.Alerts, &Alert{ProjectID: "p", Status: "resolved"})
		}
		return nil
	})
	view = overview()
	if view["status"] != StatusDown || view["openAlerts"] != float64(1) || len(view["firingAlerts"].([]any)) != 1 {
		t.Fatal(view)
	}
	var got struct{ Alerts []Alert }
	if json.Unmarshal([]byte(topologyRequest(t, a, "GET", "/api/projects/p", "", 200)), &got) != nil || len(got.Alerts) != 51 || got.Alerts[50].ID != "active" {
		t.Fatal("older open alert lost")
	}
}

func TestServerDashboardIsLocal(t *testing.T) {
	a, _ := testAgent(t)
	a.Store.Write(func(s *State) error {
		s.Servers = []*Server{{ID: "host", Name: "test", Password: "private-login"}}
		s.Projects = append(s.Projects, &Project{ID: "q"}, &Project{ID: "other"})
		for _, r := range []Resource{
			{ID: "db", Kind: "database", ServerID: "host", ProjectIDs: []string{"p", "q"}},
			{ID: "app", Kind: "container", ServerID: "host", ProjectIDs: []string{"p"}},
			{ID: "edge", Kind: "cdn", ServerID: "host", ProjectIDs: []string{"p"}},
			{ID: "self", Kind: "server", ServerID: "host", ProjectIDs: []string{"p"}},
			{ID: "remote", Kind: "backend", ServerID: "elsewhere", ProjectIDs: []string{"p"}},
		} {
			s.Resources = append(s.Resources, &r)
		}
		s.Widgets = []*Widget{{Type: "resources", ProjectID: "p", Config: map[string]any{"topology": topologyConfig{Groups: []topologyGroup{{Name: "test", ResourceIDs: []string{"app", "db", "edge"}}}, Links: []topologyLink{{From: "edge", To: "app"}, {From: "app", To: "db"}}}}}}
		return nil
	})
	raw := topologyRequest(t, a, "GET", "/api/servers/host", "", 200)
	var data struct {
		Projects []struct {
			Resources []Resource
			Topology  topologyConfig
		}
	}
	if json.Unmarshal([]byte(raw), &data) != nil || len(data.Projects) != 2 || len(data.Projects[0].Resources) != 2 || len(data.Projects[0].Topology.Links) != 1 {
		t.Fatal("unexpected host graph")
	}
	for _, v := range []string{"private-login", testIngest, `"edge"`, `"remote"`, `"self"`, `"other"`} {
		if strings.Contains(raw, v) {
			t.Errorf("unrelated data %s", v)
		}
	}
	topologyRequest(t, a, "GET", "/api/servers/missing", "", 404)
}

func TestExternalDocumentationMatchesTools(t *testing.T) {
	a, _ := testAgent(t)
	for _, scope := range []string{"panel", "ops"} {
		_, token := issueExternal(t, a, scope)
		doc := externalRequest(t, a, token, "GET", externalBase+"/docs.md", "", 200)
		skill := externalRequest(t, a, token, "GET", externalBase+"/SKILL.md", "", 200)
		if !strings.HasPrefix(skill, "---\nname: pilothouse-ops") || strings.Contains(doc+skill, token) || strings.Contains(skill, "ph_server_exec") != (scope == "ops") {
			t.Fatal("wrong manual scope")
		}
		tools := map[string]ToolDef{}
		for _, tool := range externalTools(scope) {
			tools[tool.Name] = tool
		}
		seen := map[string]bool{}
		for _, ex := range guideExamples(scope) {
			tool, ok := tools[ex.Tool]
			if !ok {
				t.Fatal("unknown tool", ex.Tool)
			}
			if err := validateExternal(tool.Parameters, ex.Body, tool.Name); err != nil {
				t.Fatal(err)
			}
			seen[tool.Name] = true
		}
		for name := range tools {
			if !seen[name] || !strings.Contains(doc, "POST /tools/"+name) {
				t.Error("missing example", name)
			}
		}
		code := 400
		if scope == "panel" {
			code = 403
		}
		externalRequest(t, a, token, "POST", externalBase+"/servers", "{}", code)
	}
	if !strings.Contains(topologyRequest(t, a, "GET", "/api/external-agent/schema?scope=ops", "", 200), "ph_memory") {
		t.Fatal("no schema preview")
	}
}

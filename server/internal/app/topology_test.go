package app

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func topologyRequest(t *testing.T, a *App, method, url, body string, want int) string {
	t.Helper()
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+a.Store.Token())
	rec := httptest.NewRecorder()
	a.Handler().ServeHTTP(rec, req)
	if rec.Code != want {
		t.Fatalf("%s got %d: %s", url, rec.Code, rec.Body.String())
	}
	return rec.Body.String()
}

func TestProjectTopologyAgentAndHTTP(t *testing.T) {
	a, ls := testAgent(t)
	err := a.Store.Write(func(s *State) error {
		s.Settings.ApprovalMode = "yolo"
		for _, rid := range []string{"cdn", "app", "bot", "db", "outside"} {
			pid := "p"
			if rid == "outside" {
				pid = "other"
			}
			s.Resources = append(s.Resources, &Resource{ID: rid, ProjectIDs: []string{pid}, Upstream: "legacy"})
		}
		s.Collectors = append(s.Collectors, &Collector{ID: "c", ProjectID: "p", Enabled: true})
		s.Widgets = append(s.Widgets, &Widget{ID: "w", Type: "resources", ProjectID: "p", Config: map[string]any{"keep": true}})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	a.Store.Metrics.Add("p", "traffic", time.Now(), 1)
	body := `{"project_id":"p","groups":[{"name":"app","resource_ids":["cdn","app"],"traffic_metric":"traffic"},{"name":"chat","entry_label":"direct","resource_ids":["bot"]}],"links":[{"from":"cdn","to":"app"},{"from":"app","to":"db"},{"from":"bot","to":"db"}]}`
	var args map[string]any
	if err := json.Unmarshal([]byte(body), &args); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Agents.ExecTool(t.Context(), ls, "ph_set_topology", args); err != nil {
		t.Fatal(err)
	}
	path := "/api/projects/p/topology"
	topologyRequest(t, a, "PUT", path, body, 200)
	topologyRequest(t, a, "PUT", path, strings.ReplaceAll(body, `"to":"db"`, `"to":"outside"`), 400)
	topologyRequest(t, a, "PUT", path, strings.ReplaceAll(body, `"traffic"`, `"missing"`), 400)
	topologyRequest(t, a, "PUT", path, strings.ReplaceAll(body, `"from":"bot"`, `"from":"app"`), 400)
	got := topologyRequest(t, a, "GET", path, "", 200)
	tool, err := a.Agents.ExecTool(t.Context(), ls, "ph_get_topology", map[string]any{"project_id": "p"})
	var saved struct {
		Topology topologyConfig
		Widget   string `json:"widget_id"`
	}
	if err != nil || json.Unmarshal([]byte(tool), &saved) != nil || saved.Widget != "w" || len(saved.Topology.Groups) != 2 || saved.Topology.Groups[1].EntryLabel != "direct" || !strings.Contains(got, "direct") {
		t.Fatal("agent and API did not read saved topology", err, tool, got)
	}
	topologyRequest(t, a, "PATCH", "/api/collectors/c", `{"resourceId":"outside"}`, 400)
	topologyRequest(t, a, "PATCH", "/api/collectors/c", `{"resourceId":"db"}`, 200)
	topologyRequest(t, a, "PATCH", "/api/resources/bot", `{"serverId":"missing"}`, 400)
	topologyRequest(t, a, "PATCH", "/api/resources/bot", `{"serverId":"local"}`, 200)
	a.Store.Read(func(s *State) {
		if len(s.Widgets) != 1 || s.Widgets[0].Config["keep"] != true || findCollector(s, "c").ResourceID != "db" {
			t.Error("widget or binding not preserved")
		}
		want := map[string]string{"cdn": "app", "app": "db", "bot": "db", "db": ""}
		for _, r := range projectResources(s, "p") {
			if r.Upstream != want[r.ID] || findResource(s, r.ID).Upstream != "legacy" {
				t.Errorf("wrong relation %+v", r)
			}
		}
	})
}

func TestSessionHistoryPages(t *testing.T) {
	a, ls := testAgent(t)
	for i := 0; i < 29; i++ {
		a.Agents.pushItem(ls, ChatItem{ID: fmt.Sprint(i), Role: "user", Text: "test"})
	}
	path := "/api/agent/sessions/" + ls.id
	before := ""
	for page, size := range []int{12, 12, 5} {
		var result struct {
			Session AgentSession
			HasMore bool
		}
		raw := topologyRequest(t, a, "GET", path+"?limit=12"+before, "", 200)
		if err := json.Unmarshal([]byte(raw), &result); err != nil {
			t.Fatal(err)
		}
		if len(result.Session.Items) != size || result.HasMore != (page < 2) {
			t.Fatalf("page %d: %v", page, result)
		}
		for j, item := range result.Session.Items {
			if item.ID != fmt.Sprint(29-12*page-size+j) {
				t.Fatal("gap in page", page, item.ID)
			}
		}
		before = "&before=" + result.Session.Items[0].ID
		if page == 0 {
			a.Agents.pushItem(ls, ChatItem{ID: "arrived", Role: "user"})
		}
	}
	topologyRequest(t, a, "GET", path+"?before=expired", "", 410)
}

func TestStorageTotalsAndProjectMount(t *testing.T) {
	sec := map[string][]string{
		"disk":    {"/dev/a 10485760 9437184 1048576 90% /", "/dev/b 31457280 6291456 25165824 20% /data", "/dev/b 31457280 6291456 25165824 20% /alias"},
		"volumes": {"-1 runtime /dev/a", "0 compose /dev/a", "1 volume /dev/b", "1 volume /dev/b"},
	}
	vals := map[string]float64{}
	rows := diskStats(sec, []string{"app", "db"}, map[string]string{"app": "application", "db": "database"}, vals)
	status, msg := storageSummary(vals)
	if len(rows) != 2 || vals["disk_pct"] != 37.5 || vals["disk_total_gb"] != 40 || vals["disk_root_pct"] != 90 || vals["project_disk_max_pct"] != 20 {
		t.Fatal("unexpected totals", rows, vals)
	}
	if status != StatusOK || !strings.Contains(msg, "37.5%") || strings.Contains(msg, "扩容") || len(rows[1].Resources) != 1 || !contains(rows[1].Volumes, "database") || !contains(rows[0].Directories, "application") || len(rows[0].Volumes) > 0 {
		t.Fatal(status, msg, rows)
	}
	sec["volumes"] = []string{"-1 runtime /dev/a"}
	vals = map[string]float64{}
	rows = diskStats(sec, []string{"app", "db"}, map[string]string{"app": "application", "db": "database"}, vals)
	if _, known := vals["project_disk_max_pct"]; known {
		t.Fatal("runtime alone cannot identify the project volume")
	}
}

func TestMonitorToolsAndFeaturedChart(t *testing.T) {
	a, ls := testAgent(t)
	if err := a.Store.Write(func(s *State) error {
		s.Settings.ApprovalMode = "yolo"
		s.Resources = append(s.Resources, &Resource{ID: "r", Name: "test", ProjectIDs: []string{"p"}, Container: "pilothouse-missing-" + NewID("fixture")})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	call := func(name string, args map[string]any) string {
		t.Helper()
		result, err := a.Agents.ExecTool(t.Context(), ls, name, args)
		if err != nil {
			t.Fatalf("%s: %s", name, err)
		}
		return result
	}
	call("ph_upsert_resource", map[string]any{"id": "r", "server_id": "local"})
	var result struct {
		ID     string
		Reused bool
	}
	for i := 0; i < 2; i++ {
		out := call("ph_monitor_resource", map[string]any{"project_id": "p", "resource_id": "r"})
		if json.Unmarshal([]byte(out), &result) != nil || result.Reused != (i == 1) || result.ID == "" {
			t.Fatalf("monitor #%d: %s", i, out)
		}
	}
	a.Store.Metrics.Add("p", "docker.r.mem_mb", time.Now().Add(-time.Minute), 64)
	a.Store.Metrics.Add("p", "docker.r.mem_mb", time.Now(), 48)
	out := call("ph_get_monitor_history", map[string]any{"collector_id": result.ID})
	var history struct {
		Logs   []ProbeLog
		Series map[string][]Point
	}
	if json.Unmarshal([]byte(out), &history) != nil || len(history.Logs) != 2 || len(history.Series["mem_mb"]) != 2 {
		t.Fatalf("history: %s", out)
	}
	topologyRequest(t, a, "GET", "/api/collectors/"+result.ID+"/history?range=1h", "", 200)
	call("ph_upsert_widget", map[string]any{"title": "memory", "type": "chart", "project_id": "p", "config": map[string]any{"featured": true, "series": []any{map[string]any{"metric": "docker.r.mem_mb"}}}})
	raw := topologyRequest(t, a, "GET", "/api/projects/p", "", 200)
	if !strings.Contains(raw, "\"peak\":64") || !strings.Contains(raw, "\"latest\":48") || strings.Contains(raw, "probeLogs") {
		t.Fatal("incorrect featured chart")
	}
}

func TestHostStorageHealthOnlyUsesCombinedUtilization(t *testing.T) {
	for _, tc := range []struct {
		disk, memory float64
		want         string
	}{
		{52.4, 67.8, StatusOK}, {84.9, 50, StatusOK}, {85, 50, StatusWarn}, {52.4, 95, StatusWarn},
	} {
		vals := map[string]float64{"disk_pct": tc.disk, "disk_root_pct": 86.8, "disk_max_pct": 86.8, "project_disk_max_pct": 86.8, "mem_pct": tc.memory}
		status, msg := storageSummary(vals)
		if status != tc.want || strings.Contains(msg, "86.8%") {
			t.Errorf("unexpected status %v: %s %s", tc, status, msg)
		}
	}
}

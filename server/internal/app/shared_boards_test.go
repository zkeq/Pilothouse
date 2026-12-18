package app

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSharedBoardBoundary(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	a.Store.Metrics.Add("p", "visits", now, 123)
	_ = a.Store.Write(func(s *State) error {
		s.Servers = append(s.Servers, &Server{ID: "server", Name: "网关 192.0.2.9", Host: "192.0.2.9", Password: "do-not-export"})
		s.Resources = append(s.Resources, &Resource{ID: "api", Name: "API", ServerID: "server", ProjectIDs: []string{"p"}, Notes: "do-not-export", Endpoint: "http://192.0.2.9"})
		c := &Collector{ID: "probe", Name: "健康检查", ProjectID: "p", Enabled: true, Type: "http", LastMessage: "do-not-export", LastStatus: StatusOK, LastRun: &now, ResourceID: "api", Config: map[string]string{"command": "do-not-export"}}
		s.Collectors = append(s.Collectors, c)
		recordServiceDay(s, c, now)
		s.Tasks = append(s.Tasks, &Task{ProjectID: "p", Name: "报告检查", Message: "文件解析失败 2001:db8::a 192.0.2.9 password=hiddenpwd " + testIngest, Status: "failed"}, &Task{ProjectID: "elsewhere", Name: "do-not-export"})
		s.Widgets = append(s.Widgets, &Widget{ID: "w", ProjectID: "p", Type: "stat", Title: "访问量", Config: map[string]any{"metric": "visits", "view": map[string]any{"code": "do-not-export"}}}, &Widget{ID: "w2", ProjectID: "p", Type: "chart", Config: map[string]any{"series": []any{map[string]any{"metric": "prj_other:visits"}}}})
		return nil
	})
	call := func(path, body string, want int) string {
		t.Helper()
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("got %d want %d: %s", w.Code, want, w.Body.String())
		}
		if want == 200 && !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
			t.Fatal("cacheable")
		}
		return w.Body.String()
	}
	const admin = "/api/shared-boards"
	call(admin, "{}", 401)
	for _, bad := range []string{`"origin":"javascript:alert(1)"`, `"origin":"https://user:pass@site"`, `"widgetIds":["w2"]`, `"serverIds":["unknown"]`, `"collectorIds":["unknown"]`} {
		topologyRequest(t, a, "POST", admin, `{"op":"save","board":{"projectId":"p","title":"test",`+bad+"}}", 400)
	}
	body := topologyRequest(t, a, "POST", admin, `{"op":"save","board":{"projectId":"p","title":"测试","enabled":true,"tasks":true,"architecture":true,"serverIds":["server"],"collectorIds":["probe"],"widgetIds":["w"],"tiles":[{"title":"统计","type":"chart","metric":"visits"}]}}`, 200)
	var b SharedBoard
	if json.Unmarshal([]byte(body), &b) != nil || !strings.HasPrefix(b.Path, "/status#sb_") {
		t.Fatal(body)
	}
	view := func(path string, want int) string {
		return call("/api/public/status", `{"token":"`+strings.TrimPrefix(path, "/status#")+`"}`, want)
	}
	view("sb_incorrect", 404)
	data := view(b.Path, 200)
	for _, s := range []string{"do-not-export", "192.0.2.9", "2001:db8", "hiddenpwd", testIngest, "sb_", "elsewhere"} {
		if strings.Contains(data, s) {
			t.Fatalf("unexpected %s", s)
		}
	}
	for _, s := range []string{"报告检查", "文件解析失败", "访问量", "统计", `"value":123`, `"v":123`, "健康检查", `"ok":1`} {
		if !strings.Contains(data, s) {
			t.Fatalf("missing %s: %s", s, data)
		}
	}
	_, panel := issueExternal(t, a, "panel")
	_, ops := issueExternal(t, a, "ops")
	endpoint := externalBase + "/tools/ph_boards"
	externalRequest(t, a, panel, "POST", endpoint, `{"op":"list"}`, 403)
	externalRequest(t, a, ops, "POST", endpoint, `{"op":"design","id":"`+b.ID+`","board":{"tasks":false,"enabled":false,"design":{"order":["tasks","metrics"],"width":1320,"sections":{"tasks":{"columns":4}},"cards":{"w":{"color":"#005544","code":"function Widget({ctx}) { return ctx.widget.value }"}}}}}`, 200)
	styled := view(b.Path, 200)
	for _, v := range []string{"报告检查", "ctx.widget.value", "#005544", `"width":1320`, `"columns":4`} {
		if !strings.Contains(styled, v) {
			t.Fatalf("missing %s in styled view", v)
		}
	}
	for _, bad := range []string{`{"order":["tasks","tasks"]}`, `{"accent":"url(https://example.org)"}`, `{"sections":{"tasks":{"columns":7}}}`, `{"cards":{"w2":{"height":90}}}`} {
		topologyRequest(t, a, "POST", admin, `{"op":"design","id":"`+b.ID+`","board":{"design":`+bad+`}}`, 400)
	}
	view(b.Path, 200)
	externalRequest(t, a, ops, "POST", endpoint, `{"op":"rotate","id":"`+b.ID+`"}`, 200)
	view(b.Path, 404)
	boards, _ := a.changeBoard("list", "", SharedBoard{})
	path := boards.([]SharedBoard)[0].Path
	view(path, 200)
	_, _ = a.changeBoard("disable", b.ID, SharedBoard{})
	view(path, 404)
}

func TestServiceDaysWindow(t *testing.T) {
	var st State
	c := &Collector{ID: "probe", LastStatus: StatusOK}
	now := time.Date(2026, 12, 10, 16, 0, 0, 0, time.UTC)
	for i := 100; i >= 0; i-- {
		recordServiceDay(&st, c, now.AddDate(0, 0, -i))
	}
	c.LastStatus = StatusDown
	recordServiceDay(&st, c, now.Add(time.Second))
	days := st.ServiceDays[c.ID]
	if len(days) != 90 || days[89].Down != 1 || days[89].OK != 1 || days[88].Down != 0 {
		t.Fatal(days)
	}
}

func TestMixedBoardCode(t *testing.T) {
	a, _ := testAgent(t)
	now := time.Now()
	a.Store.Metrics.Add("p", "count", now, 13)
	a.Store.Metrics.Add("other", "count", now, 47)
	_ = a.Store.Write(func(s *State) error {
		s.Projects = append(s.Projects, &Project{ID: "other", Name: "Other"})
		for _, pid := range []string{"p", "other"} {
			s.Widgets = append(s.Widgets, &Widget{ID: "widget" + pid, ProjectID: pid, Type: "stat", Title: pid, Config: map[string]any{"metric": "count"}})
			s.Tasks = append(s.Tasks, &Task{ProjectID: pid, Name: "not-selected"})
		}
		return nil
	})
	_, ops := issueExternal(t, a, "ops")
	endpoint := externalBase + "/tools/ph_boards"
	externalRequest(t, a, ops, "POST", endpoint, `{"op":"save","board":{"title":"混搭","enabled":true,"widgetIds":["widgetother","widgetp"],"tiles":[{"projectId":"p","title":"自选","type":"stat","metric":"count"}],"design":{"code":"function Widget({ctx}){return <div>{ctx.widget.cards.length}</div>}"}}}`, 200)
	list, _ := a.changeBoard("list", "", SharedBoard{})
	b := list.([]SharedBoard)[0]
	data, err := a.statusView(strings.TrimPrefix(b.Path, "/status#"))
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(data)
	var v struct {
		Cards []struct {
			ID    string
			Value float64
		}
		Design BoardDesign
	}
	if err := json.Unmarshal(raw, &v); err != nil || len(v.Cards) != 3 || v.Cards[0].Value != 47 || v.Cards[1].Value != 13 || v.Cards[2].ID != "tile:p:count" || !strings.Contains(v.Design.Code, "ctx.widget.cards") || strings.Contains(string(raw), "not-selected") {
		t.Fatal(string(raw), err)
	}
	externalRequest(t, a, ops, "POST", endpoint, `{"op":"save","board":{"title":"空白画板","design":{"code":"function Widget(){return <svg/>}"}}}`, 200)
}

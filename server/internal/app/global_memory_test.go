package app

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGlobalMemoryChatAndSettings(t *testing.T) {
	a, project := testAgent(t)
	project.engine = "omp"
	global := &liveSession{m: a.Agents, engine: "omp"}
	tool := func(ls *liveSession, args map[string]any) string {
		t.Helper()
		out, err := a.Agents.ExecTool(t.Context(), ls, "ph_memory", args)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	get := map[string]any{"scope": "global", "op": "get"}
	original := ""
	if tool(project, get) != "（全局记忆为空）" || strings.Contains(a.Agents.systemPrompt(project), "禁止扫盘") {
		t.Fatal("unexpected default memory or system restriction")
	}
	tool(project, map[string]any{"op": "append", "scope": "global", "content": "先核对发布时间"})
	tool(global, map[string]any{"op": "append", "scope": "global", "content": "只读监控"})
	tool(project, map[string]any{"op": "append", "project_id": "p", "content": "项目私有规则"})
	for _, session := range []*liveSession{global, project} {
		prompt := a.Agents.systemPrompt(session)
		if !strings.Contains(prompt, "先核对发布时间") || !strings.Contains(prompt, "只读监控") || strings.Contains(prompt, "项目私有规则") != (session == project) {
			t.Fatal("wrong memory scope")
		}
	}
	if err := a.Store.Flush(); err != nil {
		t.Fatal(err)
	}
	reloaded, err := OpenStore(a.Store.Dir())
	if err != nil {
		t.Fatal(err)
	}
	latest := tool(global, get)
	reloaded.Read(func(s *State) {
		if s.Settings.GlobalMemory != latest || latest != "先核对发布时间\n\n只读监控" {
			t.Fatal("memory lost on restart")
		}
	})
	for _, args := range []map[string]any{
		{"scope": "invalid", "op": "get", "project_id": "p"},
		{"scope": "global", "op": "set", "content": "bad", "project_id": "p"},
		{"scope": "global", "op": "import", "path": "missing"},
		{"scope": "global", "op": "append", "content": strings.Repeat("长", 4001)},
		{"op": "append", "content": "missing target"},
	} {
		if _, err := a.Agents.ExecTool(t.Context(), project, "ph_memory", args); err == nil {
			t.Fatal("invalid memory operation accepted")
		}
	}
	ext := &liveSession{externalTool: "ph_memory"}
	if tool(ext, get) != latest {
		t.Fatal("ops read failed")
	}
	if _, err := a.Agents.ExecTool(t.Context(), ext, "ph_memory", map[string]any{"scope": "global", "op": "set", "content": "bad"}); err == nil {
		t.Fatal("external overwrite accepted")
	}
	patch := func(previous, next string) int {
		raw, _ := json.Marshal(map[string]string{"previousGlobalMemory": previous, "globalMemory": next})
		req := httptest.NewRequest("PATCH", "/api/settings", strings.NewReader(string(raw)))
		req.Header.Set("Authorization", "Bearer "+a.Store.Token())
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, req)
		return w.Code
	}
	if patch(original, "stale") != 400 || tool(global, get) != latest {
		t.Fatal("lost concurrent update")
	}
	if patch(latest, "") != 200 || a.publicSettings()["globalMemory"] != "" {
		t.Fatal("clear failed")
	}
	if err := a.Store.Flush(); err != nil {
		t.Fatal(err)
	}
	reloaded, err = OpenStore(a.Store.Dir())
	if err != nil {
		t.Fatal(err)
	}
	reloaded.Read(func(s *State) {
		if s.Settings.GlobalMemory != "" {
			t.Fatal("explicitly cleared memory was reset")
		}
	})
}

func TestGlobalMemoryUpgrade(t *testing.T) {
	const preset = "排查问题先看已有监控、告警和发布记录。禁止扫盘、递归统计目录、压测或执行可能拖垮服务器的命令。遇到高负载、超时或我叫停时，立即停止主动探测，不要换命令重试。证据不够就说明还不能确定。"
	for _, tc := range []struct {
		version       int
		before, after string
	}{
		{1, preset, ""}, {1, "", ""}, {1, "自定义偏好", "自定义偏好"},
		{1, preset + "\n\n个人补充", preset + "\n\n个人补充"},
		{2, preset, preset},
	} {
		dir := t.TempDir()
		raw, err := json.Marshal(State{Version: tc.version, Settings: Settings{GlobalMemory: tc.before, ApprovalMode: "always-ask"}})
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "state.json"), raw, 0600); err != nil {
			t.Fatal(err)
		}
		st, err := OpenStore(dir)
		if err != nil {
			t.Fatal(err)
		}
		st.Read(func(s *State) {
			if s.Version != 2 || s.Settings.GlobalMemory != tc.after || s.Settings.ApprovalMode != "always-ask" {
				t.Fatal("unexpected migration")
			}
		})
	}
}

func TestCommandApprovalIndependentOfMemory(t *testing.T) {
	a, ls := testAgent(t)
	if err := a.Store.Write(func(s *State) error {
		s.Settings.GlobalMemory = "不要执行 du"
		s.Settings.ApprovalMode = "yolo"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	// Check approval only. No shell or remote commands are executed.
	for _, name := range []string{"bash", "ph_server_exec", "ph_upsert_action"} {
		for _, cmd := range []string{"du -sh ./logs", "find ./src -name app.go", "ls ./lib/**", "docker system df"} {
			args := map[string]any{"command": cmd}
			if err := a.Agents.approve(t.Context(), ls, name, args, ""); err != nil {
				t.Errorf("%s: %v", name, err)
			}
			if !needsApproval("always-ask", name, args) {
				t.Fatalf("missing approval for %s", name)
			}
		}
	}
}

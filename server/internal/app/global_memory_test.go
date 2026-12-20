package app

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"os/exec"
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
	original := tool(project, get)
	if !strings.Contains(original, "禁止扫盘") {
		t.Fatal(original)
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
		if s.Settings.GlobalMemory != latest || !strings.HasPrefix(latest, original) {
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

func TestAgentHeavyCommandGuard(t *testing.T) {
	a, ls := testAgent(t)
	ls.engine = "omp"
	for _, cmd := range []string{
		"df -h; lsblk -f; du -xhd1 / 2>/dev/null | sort -h; docker system df",
		"df -h / /root/data/disk; docker system df; du -sh /var/lib/docker/containers",
		"sudo /usr/bin/du -sh /var/log", "timeout 5 find / -type f", "docker system df -v",
		"docker ps -as", "docker inspect --size api", "sh -c 'ncdu /'", "fio --name=load",
		"ls -laR /", "grep -r pattern /", "stress-ng --cpu 4", "python -c 'os.walk(1)'",
	} {
		if err := a.Agents.approve(t.Context(), ls, "bash", map[string]any{"command": cmd}, ""); err == nil || err.Error() != loadWarning {
			t.Errorf("not blocked %q", cmd)
		}
	}
	for _, cmd := range []string{"df -h / /data", "findmnt -T /var/lib/docker", "docker inspect -f '{{.Mounts}}' db", "docker ps --format '{{.Names}}'", "stat /var/log/messages", "uptime; free -m"} {
		if err := checkAgentCommand(cmd); err != nil {
			t.Errorf("blocked %q", cmd)
		}
	}
	// Use a nonexistent target and an inert command to ensure tests never scan anything.
	blocked := "echo 'du -sh /var/lib/docker'"
	if err := a.Store.Write(func(s *State) error {
		s.Actions[0].Command = blocked
		s.Collectors = append(s.Collectors, &Collector{ID: "old", ProjectID: "p", Type: "command", Config: map[string]string{"command": blocked}})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	for name, args := range map[string]map[string]any{
		"ph_server_exec":      {"command": blocked, "server_id": "missing"},
		"ph_upsert_action":    {"command": blocked, "project_id": "p"},
		"ph_run_action":       {"id": "act"},
		"ph_run_collector":    {"id": "old"},
		"ph_upsert_collector": {"type": "command", "project_id": "p", "config": map[string]any{"command": blocked}},
	} {
		for _, sess := range []*liveSession{ls, {externalTool: name}} {
			if _, err := a.Agents.ExecTool(t.Context(), sess, name, args); err == nil || err.Error() != loadWarning {
				t.Errorf("%s: %v", name, err)
			}
		}
	}
}

func TestOMPGuardHook(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node unavailable")
	}
	path := filepath.Join(t.TempDir(), "guard.mjs")
	if err := os.WriteFile(path, []byte(ompGuardSource()), 0600); err != nil {
		t.Fatal(err)
	}
	test := filepath.Join(filepath.Dir(path), "test.mjs")
	if err := os.WriteFile(test, []byte(`import register from './guard.mjs';
let hook;
register({on: (name, fn) => { if (name === "tool_call") hook = fn; }});
for (const [toolName,input,want] of [
 ["bash",{command:"df -h; du -sh /"},true],["bash",{command:"docker system df"},true],
 ["bash",{command:"df -h /"},false],["grep",{path:"/"},true],["read",{path:"/etc/os-release"},false]
]) if (!!(await hook({toolName,input}))?.block !== want) throw Error(toolName);
`), 0600); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command(node, test).CombinedOutput(); err != nil {
		t.Fatalf("%s %v", out, err)
	}
}

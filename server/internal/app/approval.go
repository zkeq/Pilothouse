package app

import (
	"context"
	"errors"
	"regexp"
	"strings"
)

// Only fresh installations inherit the engine policy. Explicit choices are
// shared across engines, and missing or corrupt legacy values stay strict.
const engineDefaultApproval = "engine-default"

func validApproval(mode string) bool {
	return mode == "always-ask" || mode == "write" || mode == "yolo"
}

func approvalMode(mode string) string {
	if validApproval(mode) {
		return mode
	}
	return "always-ask"
}

func engineApproval(mode, engine string) string {
	if mode == engineDefaultApproval && engine == "omp" {
		return "yolo"
	}
	return approvalMode(mode)
}

// Only server-defined, read-only queries can skip review by default. Never
// guess whether an arbitrary shell command is safe by parsing its text.
func needsApproval(mode, name string, args map[string]any) bool {
	if mode == "yolo" {
		return false
	}
	switch name {
	case "ph_delivery":
		op := aStr(args, "op")
		return op != "list" && op != "get" && !(mode == "write" && op == "inspect")
	case "ph_boards":
		return aStr(args, "op") != "list"
	case "ph_get_channel":
		return false
	case "ph_test_channel":
		return aBool(args, "send", false)
	case "ph_get_widget", "ph_preview_widget", "ph_get_resource_usage", "ph_get_cdn_usage", "ph_get_monitor_history", "ph_get_topology", "ph_overview", "ph_tasks", "ph_query_metrics", "ph_ask", "ph_request_server", "ph_auth_link":
		return false
	case "ph_memory":
		return aStr(args, "op") != "get"
	case "ph_server_discover":
		return mode != "write"
	}
	return true
}

func confirmed(answer any) bool {
	fields, ok := answer.(map[string]any)
	if !ok || len(fields) != 1 {
		return false
	}
	choices, ok := fields["q1"].([]any)
	return ok && len(choices) == 1 && choices[0] == "确认"
}

func (m *AgentManager) approve(ctx context.Context, ls *liveSession, name string, args map[string]any, details string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	switch name {
	case "ph_server_exec", "bash", "ph_upsert_action":
		if err := checkAgentCommand(aStr(args, "command")); err != nil {
			return err
		}
	}
	if ls != nil && ls.externalTool != "" {
		if ls.externalTool != name {
			return errors.New("外置 Agent 授权与操作不符")
		}
		return nil
	}
	var mode string
	m.app.Store.Read(func(st *State) { mode = st.Settings.ApprovalMode })
	if mode == engineDefaultApproval && ls != nil {
		ls.mu.Lock()
		mode = engineApproval(mode, ls.engine)
		ls.mu.Unlock()
	}
	if !needsApproval(mode, name, args) {
		return nil
	}
	if ls == nil {
		return errors.New("缺少审批会话")
	}
	label := "本机命令"
	for _, t := range hostTools {
		if t.Name == name {
			label = t.Label
			break
		}
	}
	if details == "" {
		details = toJSON(args)
	}
	if name == "ph_upsert_collector" {
		details = "保存后会立即采集，启用后还会按计划重复执行。\n" + details
	}
	answer, err := m.askUser(ctx, ls, "执行前确认 · "+label, "confirm", []AskQuestion{{
		ID: "q1", Question: m.redact(details), Options: []AskOption{{Label: "取消"}, {Label: "确认"}},
	}})
	if err != nil {
		return err
	}
	if !confirmed(answer) {
		return errors.New("用户未批准，已取消操作")
	}
	return ctx.Err()
}

// Scrub known tokens even when they are echoed by a collector or included
// in a task message. Do not put live credentials into model-facing examples.
// Short OpenAI-compatible placeholder keys (for example "1") are not
// unique. Only mask them where the text identifies a credential.
var keyContext = regexp.MustCompile(`(?i)(\b(?:bearer\s+|(?:[a-z0-9_-]*(?:api[_-]?key|token|password|secret)|密钥|密码)["']?\s*[:=：]\s*["']?))([^\s"',;}\]]+)`)

func (m *AgentManager) redact(text string) string {
	if text == "" {
		return ""
	}
	m.app.Store.Read(func(st *State) {
		mask := func(secret string) {
			if secret == "" {
				return
			}
			if len(secret) >= 8 || text == secret {
				text = strings.ReplaceAll(text, secret, "[已隐藏]")
				return
			}
			text = keyContext.ReplaceAllStringFunc(text, func(match string) string {
				parts := keyContext.FindStringSubmatch(match)
				if parts[2] == secret {
					return parts[1] + "[已隐藏]"
				}
				return match
			})
		}
		mask(st.Token)
		mask(st.Settings.ModelAPIKey)
		for _, ch := range st.Channels {
			for _, value := range ch.Secrets {
				mask(value)
			}
		}
		for _, p := range st.Projects {
			mask(p.IngestToken)
		}
	})
	return text
}

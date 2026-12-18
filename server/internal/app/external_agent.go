package app

import (
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
)

const externalBase = "/api/v1/external-agent"

// Both discovery and dispatch use this allowlist. A newly added chat tool is
// never published implicitly. Interactive forms belong to the owner's UI.
func externalTools(scope string) []ToolDef {
	tools := []ToolDef{}
	for _, t := range hostTools {
		switch t.Name {
		case "ph_overview", "ph_upsert_project", "ph_upsert_resource", "ph_get_topology", "ph_set_topology", "ph_query_metrics", "ph_get_cdn_usage", "ph_get_resource_usage", "ph_get_monitor_history", "ph_get_widget", "ph_preview_widget", "ph_update_widget_view", "ph_upsert_widget", "ph_tasks":
		case "ph_delete":
			if scope == "panel" {
				t.Description = "删除指定的面板组件。"
				t.Parameters = obj(map[string]any{"entity": pEnum("类型", "widget"), "id": pStr("组件 ID")}, "entity", "id")
			}
		case "ph_delivery", "ph_boards", "ph_server_discover", "ph_monitor_resource", "ph_upsert_collector", "ph_run_collector", "ph_push_metrics", "ph_upsert_alert_rule", "ph_memory", "ph_upsert_action", "ph_run_action", "ph_notify", "ph_server_exec", "ph_get_channel", "ph_upsert_channel", "ph_test_channel":
			if scope != "ops" {
				continue
			}
			if t.Name == "ph_server_discover" {
				t.Description = "通过已保存的连接查看系统资源、容器和监听端口。只要求扫描时不要创建项目或采集器。"
			}
		default:
			continue
		}
		tools = append(tools, t)
	}
	return tools
}

// Validate the JSON Schema subset used by hostTools before any mutation.
func validateExternal(schema map[string]any, v any, path string) error {
	switch schema["type"] {
	case "object":
		obj, ok := v.(map[string]any)
		if !ok {
			return badRequest(path + " 应为 JSON 对象")
		}
		req, _ := schema["required"].([]string)
		for _, k := range req {
			str, isString := obj[k].(string)
			if obj[k] == nil || (isString && strings.TrimSpace(str) == "") {
				return badRequest(path + " 缺少 " + k)
			}
		}
		props, _ := schema["properties"].(map[string]any)
		for k, val := range obj {
			rule, ok := props[k].(map[string]any)
			if !ok {
				if schema["additionalProperties"] == true {
					continue
				}
				return badRequest(path + " 不支持字段 " + k)
			}
			if err := validateExternal(rule, val, path+"."+k); err != nil {
				return err
			}
		}
	case "array":
		arr, ok := v.([]any)
		if !ok {
			return badRequest(path + " 应为数组")
		}
		for i, item := range arr {
			if err := validateExternal(schema["items"].(map[string]any), item, fmt.Sprintf("%s[%d]", path, i)); err != nil {
				return err
			}
		}
	case "string":
		value, ok := v.(string)
		if !ok {
			return badRequest(path + " 应为字符串")
		}
		if vals, ok := schema["enum"].([]string); ok && !slices.Contains(vals, value) {
			return badRequest(path + " 可选值为 " + strings.Join(vals, ", "))
		}
	case "boolean":
		if _, ok := v.(bool); !ok {
			return badRequest(path + " 应为布尔值")
		}
	case "number":
		if _, ok := v.(float64); !ok {
			return badRequest(path + " 应为数字")
		}
	}
	return nil
}

func (a *App) registerExternalAgent(route func(string, handlerFunc, bool)) {
	const management = "/api/external-agent/keys"
	for _, pattern := range []string{"GET " + management, "POST " + management, "POST " + management + "/{id}/reveal", "DELETE " + management + "/{id}"} {
		route(pattern, a.manageExternalKeys, true)
	}
	register := func(method, path string, fn func(externalKey, *http.Request) (any, error)) {
		route(method+" "+externalBase+path, func(w http.ResponseWriter, r *http.Request) (any, error) {
			w.Header().Set("Cache-Control", "no-store")
			key, err := a.authenticateExternal(r)
			if err != nil {
				return nil, err
			}
			return fn(key, r)
		}, false)
	}
	a.registerAgentDocs(route)
	register("GET", "/schema", func(k externalKey, r *http.Request) (any, error) {
		return externalSchema(k.Scope, k.ExpiresAt), nil
	})
	register("GET", "/servers/{id}", func(k externalKey, r *http.Request) (any, error) {
		data, err := a.serverDashboard(nil, r)
		if err != nil {
			return nil, err
		}
		return a.externalResult(toJSON(data), k, ""), nil
	})
	register("POST", "/servers", func(k externalKey, r *http.Request) (any, error) {
		if k.Scope != "ops" {
			return nil, apiError{403, "需要服务器运维权限"}
		}
		var in Server
		if err := decode(r, &in); err != nil {
			return nil, badRequest("请提交服务器连接参数 JSON")
		}
		if in.Port < 0 || in.Port > 65535 || (in.Password == "") == (strings.TrimSpace(in.PrivateKey) == "") {
			return nil, badRequest("请检查端口并提供 password 或 privateKey 其中一项")
		}
		// The host receives login data directly from the operator's client.
		server, err := a.addServer(r.Context(), Server{Host: strings.TrimSpace(in.Host), Port: in.Port, User: in.User, Name: in.Name, Password: in.Password, PrivateKey: in.PrivateKey, Tags: in.Tags})
		if err != nil {
			return nil, err
		}
		return map[string]any{"id": server["id"], "name": server["name"], "status": server["status"]}, nil
	})
	register("GET", "/overview", func(k externalKey, r *http.Request) (any, error) {
		return a.externalTool(r, k, "ph_overview", map[string]any{"project_id": r.URL.Query().Get("project_id")})
	})
	register("GET", "/boards/{project}", func(k externalKey, r *http.Request) (any, error) {
		pid := r.PathValue("project")
		if pid == "overview" {
			pid = ""
		} else {
			var found bool
			a.Store.Read(func(s *State) {
				if p := findProject(s, pid); p != nil {
					pid = p.ID
					found = true
				}
			})
			if !found {
				return nil, notFound("项目不存在")
			}
		}
		return a.externalResult(toJSON(a.boardForRange(pid, r.URL.Query().Get("range"))), k, ""), nil
	})
	for _, path := range []string{"/credentials", "/credentials/{id}"} {
		register("GET", path, func(k externalKey, r *http.Request) (any, error) {
			return a.externalCredentials(k, r.PathValue("id"))
		})
	}
	register("POST", "/tools/{name}", func(k externalKey, r *http.Request) (any, error) {
		args := map[string]any{}
		if err := decode(r, &args); err != nil {
			return nil, err
		}
		if args == nil {
			return nil, badRequest("请提交 JSON 对象")
		}
		name := r.PathValue("name")
		result, err := a.externalTool(r, k, name, args)
		if err != nil {
			return nil, err
		}
		return map[string]any{"result": result}, nil
	})
}

func (a *App) externalTool(r *http.Request, k externalKey, name string, args map[string]any) (any, error) {
	tools := externalTools(k.Scope)
	i := slices.IndexFunc(tools, func(t ToolDef) bool { return t.Name == name })
	if i < 0 {
		return nil, apiError{403, "该密钥不能调用此操作，请查看 /schema"}
	}
	if err := validateExternal(tools[i].Parameters, args, name); err != nil {
		return nil, err
	}
	if name == "ph_upsert_resource" && len(aStrList(args, "project_ids")) == 0 {
		return nil, badRequest("请指定资源所属项目")
	}
	// Never pass a chat session, model key or global approval override to the API.
	ls := &liveSession{m: a.Agents, externalTool: name}
	out, err := a.Agents.ExecTool(r.Context(), ls, name, args)
	if err != nil {
		return nil, badRequest(a.redactExternal(err.Error()))
	}
	result := a.externalResult(out, k, name)
	if name == "ph_overview" {
		if obj, ok := result.(map[string]any); ok && obj["error"] != nil {
			return nil, notFound("项目不存在")
		}
	}
	if needsApproval("write", name, args) {
		a.Store.Log(aStr(args, "project_id"), "external-agent", "外置 Agent · "+k.Name+" · "+tools[i].Label)
	}
	return result, nil
}

func (a *App) redactExternal(text string) string {
	text = a.Agents.redact(text)
	a.Store.Read(func(s *State) {
		mask := func(value string) {
			if len(value) < 8 {
				return
			}
			data, _ := json.Marshal(value)
			text = strings.ReplaceAll(text, string(data[1:len(data)-1]), "[已隐藏]")
			text = strings.ReplaceAll(text, value, "[已隐藏]")
		}
		for _, sv := range s.Servers {
			mask(sv.Password)
			mask(sv.PrivateKey)
		}
		for _, c := range s.shareableCredentials() {
			mask(c.value)
		}
		for _, k := range s.ExternalKeys {
			mask(k.bearer(s.Token))
		}
	})
	return text
}

func (a *App) externalResult(text string, k externalKey, name string) any {
	text = a.redactExternal(text)
	var v any
	if json.Unmarshal([]byte(text), &v) != nil {
		return text
	}
	if name == "ph_overview" && k.Scope == "panel" {
		view, _ := v.(map[string]any)
		// Dashboard authors need metric names and resource IDs, not command bodies.
		for _, field := range []string{"collectors", "actions"} {
			rows, _ := view[field].([]any)
			for _, item := range rows {
				row, _ := item.(map[string]any)
				delete(row, "config")
				delete(row, "command")
			}
		}
		delete(view, "memory")
	}
	return v
}

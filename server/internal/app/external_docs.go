package app

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
)

// The web prompt, SKILL.md, protocol and schema examples share one guide.
//
//go:embed external-guide.md
var externalGuide string

func externalInstructions(scope string) string {
	intro, ops, _ := strings.Cut(externalGuide, "<!-- ops -->")
	extra, end, _ := strings.Cut(ops, "<!-- endops -->")
	if scope == "panel" {
		extra = "\n### 权限边界\n本密钥仅用于面板编辑。服务器接入、安装工具、命令、项目记忆、采集器、告警、通知和运维动作需要用户授予服务器运维权限。完整工作流程见 /api/protocol.md。\n"
	}
	return intro + extra + end
}

func externalEndpoints(scope string) map[string]string {
	paths := map[string]string{
		"GET /schema":                  "当前密钥的 scope、expiresAt、tools、参数规范与示例。每个工具的 parameters 定义请求体。",
		"GET /SKILL.md":                "可安装的技能说明。文档不包含密钥，凭据须由调用者提供。",
		"GET /docs.md":                 "REST 接口文档、字段、示例和错误处理。",
		"GET /overview?project_id=...": "省略 project_id 返回项目和服务器列表。指定后读取 activeHealth、资源、采集器、组件、规则和动作。",
		"GET /servers/{id}":            "读取 server、关联项目 projects 及容器 samples。按资源 ID 和有向边去重，组合架构图。",
		"GET /boards/{project_id}":     "组件数组，每项含 id、title、type、size、order、pinned、config 和实时解析的 data。总控台使用 overview。",
		"GET /credentials":             "已授权凭据元数据数组。按 id、kind、name、target 选择，不含值。",
		"GET /credentials/{id}":        "返回 credential 和 value。仅在受信任的客户端内使用，不输出正文。",
		"POST /tools/{name}":           "直接提交工具 JSON 参数，成功读 result，失败读 error。写入即时生效。",
	}
	if scope == "ops" {
		paths["POST /servers"] = "接入新主机。host 必填，name、port、user、tags 可选。password 和 privateKey 二选一，由可信客户端直接注入，验证 SSH 后返回 id、name、status。"
	}
	return paths
}

type externalExample struct {
	Tool string         `json:"tool"`
	Body map[string]any `json:"body"`
}

func guideExamples(scope string) []externalExample {
	var rows []externalExample
	for _, line := range strings.Split(externalInstructions(scope), "\n") {
		if !strings.HasPrefix(line, "ph_") {
			continue
		}
		name, body, _ := strings.Cut(line, " ")
		var args map[string]any
		if json.Unmarshal([]byte(body), &args) == nil {
			rows = append(rows, externalExample{name, args})
		}
	}
	return rows
}

func externalSchema(scope string, expires any) map[string]any {
	return map[string]any{
		"version": 1, "scope": scope, "expiresAt": expires, "basePath": externalBase,
		"authorization": "Authorization: Bearer <external-agent-key>",
		"skill":         externalBase + "/SKILL.md", "protocol": "/api/protocol.md", "documentation": externalBase + "/docs.md",
		"endpoints": externalEndpoints(scope), "tools": externalTools(scope), "examples": guideExamples(scope),
		"notes": []string{"先用 ph_get_widget 读取配置。ph_preview_widget 仅读取样本，ph_update_widget_view 按原 id 合并 view。使用 ph_upsert_widget 时 config 传完整对象。", "仅执行用户指定的操作。扫描不接入。", "检查 firstRun.status、命令退出码和面板实际数据。"},
	}
}

func externalReference(scope string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# Pilothouse 外置 Agent REST API v1\n\n根路径 %s，权限 %s。请求头使用 Authorization: Bearer <Agent SK>。POST 使用 application/json。公开手册不包含实例数据，实际权限请带 SK 查询 /schema。\n\n", externalBase, scope)
	paths := externalEndpoints(scope)
	var names []string
	for path := range paths {
		names = append(names, path)
	}
	sort.Strings(names)
	for _, path := range names {
		fmt.Fprintf(&b, "- `%s` %s\n", path, paths[path])
	}
	b.WriteString("\n## 返回与错误\n\nGET 直接读正文。POST /tools/{name} 成功返回 {\"result\":...}，失败返回 {\"error\":\"...\"}。400 检查参数或执行错误，401 检查 SK，403 检查 scope，404 检查 ID 与凭据授权，500 检查服务端。工具成功时也要检查 firstRun、exit 和 data。写操作没有自动回滚或通用幂等键，断线后先读回。\n\n")
	examples := guideExamples(scope)
	for _, tool := range externalTools(scope) {
		fmt.Fprintf(&b, "## POST /tools/%s · %s\n\n%s\n\n", tool.Name, tool.Label, tool.Description)
		for _, example := range examples {
			if example.Tool == tool.Name {
				body, _ := json.Marshal(example.Body)
				fmt.Fprintf(&b, "请求示例\n\n```json\n%s\n```\n\n", body)
			}
		}
		fmt.Fprintf(&b, "参数规范\n\n```json\n%s\n```\n\n", toJSON(tool.Parameters))
	}
	return b.String()
}

func (a *App) registerAgentDocs(route func(string, handlerFunc, bool)) {
	route("GET /api/external-agent/schema", func(w http.ResponseWriter, r *http.Request) (any, error) {
		w.Header().Set("Cache-Control", "no-store")
		return externalSchema(r.URL.Query().Get("scope"), nil), nil
	}, true)
	// The public manuals are static references. A bearer narrows examples
	// to its allowed tools without reflecting credentials or server state.
	for _, path := range []string{"/api/protocol.md", externalBase + "/SKILL.md", externalBase + "/docs.md"} {
		route("GET "+path, func(w http.ResponseWriter, r *http.Request) (any, error) {
			w.Header().Set("Cache-Control", "no-store")
			scope := "ops"
			if r.Header.Get("Authorization") != "" {
				k, err := a.authenticateExternal(r)
				if err != nil {
					return nil, err
				}
				scope = k.Scope
			} else if r.URL.Query().Get("scope") == "panel" {
				scope = "panel"
			}
			var text string
			switch path {
			case "/api/protocol.md":
				text = "# Pilothouse 运维协议 v1\n\nAPI 根路径 " + externalBase + "。手册不包含密钥。实际可用操作以带 SK 读取的 /schema 为准。参数文档见 " + externalBase + "/docs.md。\n\n" + externalInstructions(scope)
			case externalBase + "/SKILL.md":
				text = "---\nname: pilothouse-ops\ndescription: 通过 Pilothouse REST API 维护项目、服务器架构、图表、监控、告警与运维记忆。\n---\n\n# Pilothouse 运维\n\n从操作者获得实例 API 根地址（以 " + externalBase + " 结尾）和专用 Agent SK。可通过 PILOTHOUSE_API 和 PILOTHOUSE_AGENT_SK 环境变量注入。请求头为 Authorization: Bearer <Agent SK>。使用已给出的实例，不自行推测地址。首先读取 /schema 和 /overview，按本次授权操作。无需已有会话。\n\n" + externalInstructions(scope)
			default:
				text = externalReference(scope)
			}
			w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			_, err := w.Write([]byte(text))
			return nil, err
		}, false)
	}
}

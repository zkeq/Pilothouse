package app

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

type channelPatch struct {
	Type    string            `json:"type"`
	Name    string            `json:"name"`
	Project *string           `json:"projectId"`
	Level   string            `json:"minSeverity"`
	Enabled *bool             `json:"enabled"`
	Config  map[string]string `json:"config"`
	Secrets map[string]string `json:"secrets"`
}

func (a *App) channels(id string, agent bool) []Channel {
	out := []Channel{}
	a.Store.Read(func(s *State) {
		for _, row := range s.Channels {
			if id != "" && row.ID != id {
				continue
			}
			c := *row
			if c.Type == "script" {
				c.Config = copyMap(c.Config)
			} else if agent {
				c.Config = nil
				c.LastError = ""
			} else {
				c.Config = maskConfig(c.Config)
			}
			c.Secrets = map[string]string{}
			for k := range row.Secrets {
				c.Secrets[k] = "••••"
			}
			out = append(out, c)
		}
	})
	return out
}

func (a *App) saveChannel(id string, in channelPatch) (string, error) {
	// Compile and initialize untrusted source outside the store lock, without event data or secrets.
	if code, ok := in.Config["code"]; ok {
		program, err := scriptProgram(code)
		if err != nil {
			return "", badRequest(err.Error())
		}
		result, err := runNotificationJS(program, `typeof build === "function" && (typeof accept === "undefined" || typeof accept === "function") ? "ok" : "missing"`)
		if err != nil || result != "ok" {
			return "", badRequest("请检查脚本初始化、build 和可选的 accept 函数")
		}
	}
	var c Channel
	creating := id == ""
	err := a.Store.Write(func(s *State) error {
		var dest *Channel
		if creating {
			if in.Type == "" {
				return badRequest("请选择渠道类型")
			}
			c = Channel{ID: NewID("chn"), Name: in.Type, Type: in.Type, MinSeverity: "warning", Enabled: in.Type != "script"}
		} else {
			for _, ch := range s.Channels {
				if ch.ID == id {
					dest = ch
					c = *ch
					break
				}
			}
			if dest == nil {
				return notFound("渠道不存在")
			}
			if in.Type != "" && in.Type != c.Type {
				return badRequest("不能更改已有渠道的类型")
			}
		}
		c.Config = copyMap(c.Config)
		c.Secrets = copyMap(c.Secrets)
		if in.Name != "" {
			c.Name = in.Name
		}
		if in.Level != "" {
			c.MinSeverity = in.Level
		}
		if _, ok := severityRank[c.MinSeverity]; !ok {
			return badRequest("请选择有效的推送级别")
		}
		if in.Enabled != nil {
			c.Enabled = *in.Enabled
		}
		if in.Project != nil {
			c.ProjectID = *in.Project
			if c.ProjectID != "" {
				p := findProject(s, c.ProjectID)
				if p == nil {
					return badRequest("关联项目不存在")
				}
				c.ProjectID = p.ID
			}
		}
		if endpoint, ok := in.Config["endpoint"]; ok && endpoint != c.Config["endpoint"] && len(c.Secrets) > 0 {
			return badRequest("已绑定密钥的渠道不能更换请求地址，请新建渠道或先移除密钥")
		}
		for k, v := range in.Config {
			if c.Type == "script" && k != "endpoint" && k != "code" && k != "params" {
				return badRequest("自定义通知仅支持 endpoint、code、params，凭据请单独填写")
			}
			if !strings.HasPrefix(v, "••••") {
				c.Config[k] = v
			}
		}
		for k, v := range in.Secrets {
			if c.Type != "script" || !secretName.MatchString(k) || len(v) > 8192 {
				return badRequest("请检查密钥名称及长度")
			}
			if v == "" {
				delete(c.Secrets, k)
			} else if v != "••••" {
				c.Secrets[k] = v
			}
		}
		if c.Type == "script" {
			if err := validateScriptConfig(c); err != nil {
				return badRequest(err.Error())
			}
			if len(c.Secrets) > 32 {
				return badRequest("每个渠道最多绑定 32 个密钥")
			}
		}
		if creating {
			s.Channels = append(s.Channels, &c)
		} else {
			*dest = c
		}
		return nil
	})
	if err == nil {
		a.Store.Changed("channels", "")
	}
	return c.ID, err
}

func (a *App) testChannel(ctx context.Context, id string, send bool) (channelResult, error) {
	var c Channel
	event := notification{Severity: "critical", Title: "Pilothouse 测试通知", Message: "通知测试", Test: true, At: time.Now().Unix()}
	a.Store.Read(func(s *State) {
		for _, ch := range s.Channels {
			if ch.ID == id {
				c = *ch
				c.Config = copyMap(ch.Config)
				c.Secrets = copyMap(ch.Secrets)
				if p := findProject(s, c.ProjectID); p != nil {
					event.ProjectID = p.ID
					event.Project = p.Name
				}
				break
			}
		}
	})
	if c.ID == "" {
		return channelResult{}, notFound("渠道不存在")
	}
	return a.Alerts.deliver(ctx, c, event, !send)
}

func (a *App) registerChannels(api func(string, handlerFunc)) {
	api("GET /api/channels", func(w http.ResponseWriter, r *http.Request) (any, error) {
		w.Header().Set("Cache-Control", "no-store")
		return a.channels("", false), nil
	})
	save := func(w http.ResponseWriter, r *http.Request) (any, error) {
		var input channelPatch
		if err := decode(r, &input); err != nil {
			return nil, err
		}
		id, err := a.saveChannel(r.PathValue("id"), input)
		if err != nil {
			return nil, err
		}
		return map[string]any{"id": id, "ok": true}, nil
	}
	api("POST /api/channels", save)
	api("PATCH /api/channels/{id}", save)
	api("DELETE /api/channels/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		if _, err := a.DeleteEntity("channel", r.PathValue("id")); err != nil {
			return nil, notFound("渠道不存在")
		}
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/channels/{id}/test", func(w http.ResponseWriter, r *http.Request) (any, error) {
		result, err := a.testChannel(r.Context(), r.PathValue("id"), r.URL.Query().Get("preview") != "1")
		if err != nil {
			return nil, badRequest(err.Error())
		}
		return result, nil
	})
}

func channelTools() []ToolDef {
	return []ToolDef{
		{Name: "ph_get_channel", Label: "读取通知渠道", Description: "列出通知渠道或按 id 读取脚本、公开参数、级别、所属项目及已绑定的密钥名称。不会返回密钥值。", Parameters: obj(map[string]any{"id": pStr("可选，渠道 ID")})},
		{Name: "ph_upsert_channel", Label: "维护通知渠道", Description: "创建或局部更新自定义 JavaScript 通知，先 ph_get_channel，传 id 更新。新建需 name、endpoint、code，默认关闭。已有内置渠道可改名称、启用、级别和项目。禁止在代码或公开参数放密钥或手机号，由用户在设置中单独绑定。build(event,params,secrets) 返回 {method,headers,body,query} 或 null 跳过。event 含 projectId,project,severity,title,message,at(秒),test。告警另含 phase（firing 或 resolved），采集器告警的 attempts 为触发轮次的检测总次数。可选 accept(status,data) 返回 true 确认受理。可用 base64、sha256、hmac(算法,密钥,内容,格式)。先 ph_test_channel 预演。", Parameters: obj(map[string]any{"id": pStr("更新必填"), "name": pStr("渠道名称"), "endpoint": pStr("固定 HTTPS URL，不含查询参数"), "code": pStr("同步 JavaScript 函数源码"), "params": pFreeObj("非敏感参数对象，整体替换"), "min_severity": pEnum("最低级别", "critical", "warning", "info"), "enabled": pBool("是否启用"), "project_id": pStr("限定项目 ID，空字符串表示所有项目")})},
		{Name: "ph_test_channel", Label: "验证单个通知渠道", Description: "指定 id，默认预演，仅构造请求，不联网。仅经用户明确同意才传 send=true，会真实发一条测试（即使渠道关闭），可能收费。不要重复发送。", Parameters: obj(map[string]any{"id": pStr("渠道 ID"), "send": pBool("真实发送，默认 false")}, "id")},
	}
}

func (a *App) channelTool(ctx context.Context, name string, args map[string]any) (string, error) {
	id := aStr(args, "id")
	switch name {
	case "ph_get_channel":
		channels := a.channels(id, true)
		if id != "" {
			if len(channels) == 0 {
				return "", fmt.Errorf("找不到通知渠道")
			}
			return toJSON(channels[0]), nil
		}
		return toJSON(channels), nil
	case "ph_test_channel":
		result, err := a.testChannel(ctx, id, aBool(args, "send", false))
		if err != nil {
			// Native providers can echo request URLs or credentials in errors.
			if rows := a.channels(id, true); len(rows) == 1 && rows[0].Type != "script" {
				return "", fmt.Errorf("内置渠道测试失败，请在设置中核对配置与发送记录")
			}
		}
		return toJSON(result), err
	}
	in := channelPatch{Name: aStr(args, "name"), Level: aStr(args, "min_severity"), Config: map[string]string{}}
	if id == "" && in.Name == "" {
		return "", badRequest("新建渠道需要名称")
	}
	for _, k := range []string{"code", "endpoint"} {
		if aHas(args, k) {
			in.Config[k] = aStr(args, k)
		}
	}
	if aHas(args, "params") {
		b, err := json.Marshal(args["params"])
		if err != nil {
			return "", err
		}
		in.Config["params"] = string(b)
	}
	if id == "" || len(in.Config) > 0 {
		in.Type = "script"
	}
	if aHas(args, "project_id") {
		pid := aStr(args, "project_id")
		in.Project = &pid
	}
	if aHas(args, "enabled") {
		enabled := aBool(args, "enabled", false)
		in.Enabled = &enabled
	}
	id, err := a.saveChannel(id, in)
	if err != nil {
		return "", err
	}
	return toJSON(map[string]string{"id": id}), nil
}

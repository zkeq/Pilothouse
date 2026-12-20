package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ToolDef describes a host tool exposed to the agent (same shape for omp and the builtin engine).
type ToolDef struct {
	Name        string         `json:"name"`
	Label       string         `json:"label,omitempty"`
	Description string         `json:"description"`
	Parameters  map[string]any `json:"parameters"`
}

func obj(props map[string]any, required ...string) map[string]any {
	o := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		o["required"] = required
	}
	return o
}

func pStr(desc string) map[string]any  { return map[string]any{"type": "string", "description": desc} }
func pNum(desc string) map[string]any  { return map[string]any{"type": "number", "description": desc} }
func pBool(desc string) map[string]any { return map[string]any{"type": "boolean", "description": desc} }
func pEnum(desc string, vals ...string) map[string]any {
	return map[string]any{"type": "string", "description": desc, "enum": vals}
}
func pStrList(desc string) map[string]any {
	return map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": desc}
}
func pFreeObj(desc string) map[string]any {
	return map[string]any{"type": "object", "description": desc, "additionalProperties": true}
}

func init() {
	hostTools = append(hostTools, topologyTools...)
	hostTools = append(hostTools, widgetTools()...)
	hostTools = append(hostTools, channelTools()...)
	hostTools = append(hostTools, sharedBoardTools()...)
	hostTools = append(hostTools, deliveryTool())
}

var hostTools = []ToolDef{
	{Name: "ph_overview", Label: "查看面板状态", Description: "读取 Pilothouse 当前状态。不传 project_id 返回全部项目概览、服务器与通知渠道；传 project_id 返回该项目的资源链路、采集器、面板组件、告警规则、运维动作、已有指标名与项目记忆。开始任何工作前先调用。健康检查以 activeHealth 为准，其中 servers[].storage.warning 已按所有磁盘总容量判定，firingAlerts 是当前未处理告警。",
		Parameters: obj(map[string]any{"project_id": pStr("项目 ID（可选）")})},
	{Name: "ph_upsert_project", Label: "创建/更新项目", Description: "创建或更新一个项目。项目是把分散在不同厂商的前端、后端、服务器、CDN、业务任务归到一起的容器。",
		Parameters: obj(map[string]any{"id": pStr("已有项目 ID，更新时传"), "name": pStr("项目名"), "description": pStr("一句话说明"), "tags": pStrList("标签")}, "name")},
	{Name: "ph_upsert_resource", Label: "关联资源", Description: "创建或更新项目资源（前端、后端、CDN、服务器、容器、域名、数据库等），描述部署位置与请求链路。一个资源可以属于多个项目（例如共享服务器）。复杂架构应另用 ph_set_topology 保存多条边和分组。upstream 填下一跳资源 ID，用于画出 用户→CDN→前端→后端→容器 的链路。",
		Parameters: obj(map[string]any{
			"id": pStr("更新时传"), "project_ids": pStrList("所属项目 ID 列表"),
			"kind":     pEnum("资源角色", "frontend", "backend", "cdn", "server", "container", "database", "domain", "queue", "storage", "other"),
			"provider": pStr("厂商/平台，如 edgeone, cloudflare, tencentcloud, aliyun, docker, vercel, self"),
			"name":     pStr("显示名"), "endpoint": pStr("访问地址/域名/区域 ID"), "server_id": pStr("实际部署的服务器 ID，用于架构图同机分组，可用 ph_get_topology 查询。留空解除关联。"),
			"container": pStr("容器名，滚动发布可用 api-bg-*，应与采集器的 config.container 一致"), "upstream": pStr("请求的下一跳资源 ID"), "meta": pFreeObj("其他键值，如 zone_id、site_id、region"), "notes": pStr("备注"),
			"detail": pFreeObj("任意资源详情。{title,metrics:[{metric,label,unit,agg}]}，metric 取项目内指标名，agg 支持 last/max/avg/min/sum/delta。传 {} 恢复自动。"),
		}, "project_ids", "kind", "name")},
	{Name: "ph_request_server", Label: "请求服务器凭据", Description: "在对话中弹出服务器登录表单，让用户填写 IP、端口、账号、密码或私钥。凭据不会经过模型。会阻塞直到用户提交，随后自动测试 SSH 连接并返回 server_id 与系统信息。需要接入新服务器时必须用它，不要让用户把密码发在聊天里。",
		Parameters: obj(map[string]any{"name": pStr("建议的服务器名"), "host": pStr("已知的 IP/域名（可预填）"), "user": pStr("预填用户名，默认 root"), "port": pNum("预填端口，默认 22"), "reason": pStr("为什么需要这台服务器")})},
	{Name: "ph_server_exec", Label: "在服务器执行", Description: "通过 SSH 在已接入的服务器上执行 shell 命令（server_id=local 表示 Pilothouse 所在主机）。返回 stdout/stderr/退出码。用于排障、查看日志、查看 docker。",
		Parameters: obj(map[string]any{"server_id": pStr("服务器 ID"), "command": pStr("shell 命令"), "timeout_sec": pNum("超时秒数，默认 60")}, "server_id", "command")},
	{Name: "ph_server_discover", Label: "探查服务器", Description: "探查一台服务器：系统信息、CPU/内存/磁盘、Docker 容器列表（名称/镜像/状态/端口）、监听端口。接入服务器后用它找出候选容器，再用 ph_ask 让用户选择要关联的容器。",
		Parameters: obj(map[string]any{"server_id": pStr("服务器 ID")}, "server_id")},
	{Name: "ph_ask", Label: "请用户选择", Description: "在对话中给用户一个选择框（单选或多选，用户也可以自由输入）。阻塞直到用户回答，返回所选项。用于：选择要关联的容器、确认要监控哪些指标、执行危险操作前确认。",
		Parameters: obj(map[string]any{
			"question": pStr("问题"), "title": pStr("卡片标题"),
			"options": map[string]any{"type": "array", "description": "选项", "items": obj(map[string]any{"label": pStr("选项文本"), "description": pStr("补充说明")}, "label")},
			"multi":   pBool("是否多选"),
		}, "question", "options")},
	{Name: "ph_auth_link", Label: "展示授权链接", Description: "在对话中醒目地展示一个 CLI 登录/授权链接（OAuth 链接或设备码页面），用户在手机或电脑浏览器打开完成授权。若 CLI 授权完成后会跳转到 http://localhost:PORT/... 回调地址（例如 wrangler login），设置 callback_relay=true：用户可以把浏览器地址栏里失败的 localhost 地址粘贴回来，Pilothouse 会在本机代为请求，从而完成登录。调用后立即返回，然后你应等待 CLI 进程完成（建议后台运行 CLI 并轮询其输出或状态命令）。",
		Parameters: obj(map[string]any{"url": pStr("授权链接"), "title": pStr("如：登录 Cloudflare"), "provider": pStr("厂商"), "instructions": pStr("给用户的简短说明"), "user_code": pStr("设备码（如有）"), "callback_relay": pBool("回调指向 localhost 时为 true")}, "url", "title")},
	{Name: "ph_upsert_collector", Label: "配置采集器", Description: "创建或更新一个周期采集器，保存后会立即运行一次并返回结果。类型：\n- http: config{url, method?, expectStatus?(如 \"200,301\"), keyword?, slowMs?, insecure?}；指标 up, latency_ms, status_code, cert_days\n- server: config{serverId}；指标 cpu_pct, load1, mem_pct, mem_used_mb, mem_total_mb, disk_pct（整机汇总）, disk_free_gb, disk_total_gb, disk_max_pct（仅明细）, disk_days_left, net_rx_kbps, net_tx_kbps, uptime_h, containers_running\n- docker: config{serverId, container}；容器名可用 api-bg-*，每次仅采最新就绪的运行实例。资源与采集器均用同一模式，修改时传原 id；指标 up, cpu_pct, mem_mb, mem_pct, restarts, uptime_h, pids\n- command: config{command}，在 Pilothouse 主机执行（可调用已登录的 CLI，如 tccli、wrangler、curl 厂商 API），输出一个数字或 JSON {\"status\":\"ok|warn|down\",\"message\":\"...\",\"metrics\":{\"visits_24h\":123},\"data\":[{...表格行}]}\n- ssh_command: config{serverId, command}，在远程服务器执行，输出格式同 command\n- push: 不主动采集，由外部系统通过 ingest 接口推送\n指标最终名称 = metric_prefix + 指标名，例如 metric_prefix=\"api.\" 得到 api.latency_ms。interval_sec 默认 300（5 分钟），由用户决定。",
		Parameters: obj(map[string]any{
			"id": pStr("更新时传"), "project_id": pStr("项目 ID"), "resource_id": pStr("关联资源 ID"), "name": pStr("名称"),
			"type":         pEnum("采集类型", "http", "server", "docker", "command", "ssh_command", "push"),
			"interval_sec": pNum("采集周期秒数，默认 300"), "metric_prefix": pStr("指标前缀，如 web. / api. / srv."),
			"config": pFreeObj("类型相关配置，值均为字符串。定时采集可用 retryDelays 指定三次重试各自等待的正整数秒数，如 10,30,60。更新同一采集器可只传此配置项，空字符串恢复默认 10,10,10。"), "fail_after": pNum("连续失败告警门槛，默认且最低 4 次。定时采集失败后最多重试 3 次，每轮结束时判断"), "enabled": pBool("是否启用，默认 true"),
		}, "project_id", "name", "type")},
	{Name: "ph_run_collector", Label: "立即采集", Description: "立即运行一次采集器并返回结果，用于验证配置。",
		Parameters: obj(map[string]any{"id": pStr("采集器 ID")}, "id")},
	{Name: "ph_upsert_widget", Label: "配置面板组件", Description: "在项目面板（或 project_id=\"overview\" 的首页总控台）上创建/更新组件。pinned=true 时组件会出现在首页该项目那一行（建议每个项目置顶 2~4 个最关键的数字）。\n类型与 config：\n- stat: {metric, unit?, decimals?, agg?: last|sum|avg|max|min|delta, range?: \"24h\", sparkline?: true, warnAbove?, critAbove?, warnBelow?, critBelow?, hint?}\n- chart: {series:[{metric, label?, project?, factor?, kind?:line|bar|area,stack?,color?,counter?:daily|total|interval|gauge}], range?: 1h|6h|12h|24h|3d|7d|30d, kind?: area|line|bar, unit?, decimals?, featured?: true}。当日累计用 daily、持续计数器用 total，默认展示累计，可切换分时。项目页选择时间范围会临时覆盖图表的 range。分段用量用 interval，瞬时值用 gauge。featured=true 在项目架构图下方优先展示该图和当前值、峰值。每项目一张，优先复用原图。\n- gauge: {metric, max?: 100, unit?: \"%\", warn?: 80, crit?: 90}\n- status: {collectors?: [采集器ID...]}（省略则列出项目全部采集器）\n- progress: {source: \"tasks\", group?, range?: \"24h\"} 业务任务完成度；或 {metric, max}\n- tasks: {group?, limit?: 20, onlyFailed?}\n- ranking: {series:[{metric,label?,detail?,project?}],agg?:last|sum|increase|avg|max,range?:24h,unit?,labelTitle?,valueTitle?,limit?:8}。按服务器、路径等展示降序数值、总计和占比。先核对真实指标，每个来源一行。快照用 last，独立增量用 sum，累计计数器用 increase，不能累加重复快照。也可用 {collector_id,labelKey?,detailKey?,valueKey?} 取最新 data 数组，默认 label/detail/value。不要把 CDN 请求当成服务器访问。\n- table: {collector_id, columns?: [{key, label}]}，展示 command 采集器输出的 data 数组\n- alerts: {limit?}\n- resources: 用 ph_get_topology 和 ph_set_topology 保存架构关系，避免用空 config 覆盖已有图\n- markdown: {text}\n- custom: {code}，code 是一个 React 函数组件源码（JSX），必须命名为 Widget，签名 function Widget({ ctx })。ctx 提供 ctx.metric(name) 最新值、ctx.series(name) 点数组[{t,v}]、ctx.data 采集器 data、ctx.fmt(n, decimals)、ctx.Sparkline 组件({points,height})、ctx.tasks 最近任务、ctx.theme 颜色。只用内联样式。\n所有组件可选 config.view={columns:1..12,mobileColumns:1..2,height:80..1200,inputs?:[{project,metric,label}],code?:JSX}。JSX 用 function Widget({ctx}) 返回界面，ctx.widget 为原始展示数据，ctx.lines 优先取附加指标，每条有 label、points。用 ctx.TimeChart 绘图，series 逐条指定 kind=line|area|bar、stack 同名叠柱。ctx.usage.groups 和 ctx.usage.total 是首页分时数据，ctx.usage.trend 是细粒度总量曲线。修改现有组件先 ph_get_widget，局部更新用 ph_preview_widget 和 ph_update_widget_view。项目 chart 的 config.placement=traffic 可替换架构旁的默认流量图。采集走 ph_upsert_collector，代码禁止携带密钥。首页总控台组件引用指标时在 config 中加 project 字段指明项目 ID。首页首张用量图设 config.usageLayout=projectOverlay 可在堆叠柱上叠加每项目一条同色曲线。config.kind=area（渐变）或 line，series 每项带 project，同项目的同单位用量合为一条线。只要分项目折线用 projects，堆叠柱与合计线用 stacked。保留已有布局。size: sm(1/4) md(1/3) lg(1/2) xl(整行)。",
		Parameters: obj(map[string]any{
			"id": pStr("更新时传"), "project_id": pStr("项目 ID，或 overview"), "title": pStr("标题"),
			"type": pEnum("组件类型", "stat", "chart", "gauge", "status", "progress", "tasks", "table", "ranking", "alerts", "resources", "markdown", "custom"),
			"size": pEnum("宽度", "sm", "md", "lg", "xl"), "pinned": pBool("置顶到首页项目行"), "order": pNum("排序"), "config": pFreeObj("类型相关配置"),
		}, "project_id", "title", "type")},
	{Name: "ph_query_metrics", Label: "查询指标", Description: "查询项目指标。不传 metric 时列出所有指标名与最新值；传 metric 时返回该时间范围的统计与采样点。指标可能已停采，按 at 区分。当前健康与告警以 ph_overview 的 activeHealth 为准，单盘不参与默认告警。",
		Parameters: obj(map[string]any{"project_id": pStr("项目 ID"), "metric": pStr("指标名"), "range": pStr("1h|6h|12h|24h|3d|7d|30d，默认 24h")}, "project_id")},
	{Name: "ph_push_metrics", Label: "写入指标", Description: "metrics 写入当前值。补录历史时传 metrics={}，history 为完整指标名到 [{t,v}] 的映射，t 为过去 30 天内的 Unix 秒。每次最多 5000 点，跳过同秒已有采样，历史值不触发当前告警。只使用真实来源。持续采集请用采集器。",
		Parameters: obj(map[string]any{"project_id": pStr("项目 ID"), "metrics": pFreeObj("指标名→当前值，纯补录时传 {}"), "history": pFreeObj("历史指标名→[{t:Unix秒,v:数值}]，不触发实时告警")}, "project_id", "metrics")},
	{Name: "ph_upsert_alert_rule", Label: "配置告警规则", Description: "为指标设置阈值告警，触发后推送到所有通知渠道。采集器失败与业务任务失败会自动告警，无需配置。",
		Parameters: obj(map[string]any{"id": pStr("更新时传"), "project_id": pStr("项目 ID"), "name": pStr("规则名"), "metric": pStr("指标全名"), "op": pEnum("比较", ">", ">=", "<", "<=", "==", "!="), "threshold": pNum("阈值"), "for": pNum("连续几次满足才触发，默认 1"), "severity": pEnum("级别", "info", "warning", "critical")}, "project_id", "name", "metric", "op", "threshold")},
	{Name: "ph_memory", Label: "运维记忆", Description: "用户要求全局记住时用 scope=global，不传 project_id。默认项目记忆需 project_id。get 读取，append 追加，set 覆盖。仅项目支持 import 导入手册并记录来源。全局写入仅限面板内对话或设置。",
		Parameters: obj(map[string]any{"scope": pEnum("记忆范围，默认 project", "project", "global"), "project_id": pStr("项目记忆必填"), "op": pEnum("操作", "get", "set", "append", "import"), "content": pStr("set/append 的内容（Markdown）"), "path": pStr("import 的文件路径"), "server_id": pStr("文件所在服务器，留空为本机")}, "op")},
	{Name: "ph_tasks", Label: "业务任务", Description: "查看项目的业务任务运行情况和上报地址。示例使用环境变量，密钥由用户在项目的「业务任务」页复制。重启服务前用它确认没有运行中的任务。",
		Parameters: obj(map[string]any{"project_id": pStr("项目 ID"), "status": pEnum("过滤状态", "queued", "running", "success", "failed", "cancelled"), "limit": pNum("条数，默认 30")}, "project_id")},
	{Name: "ph_upsert_action", Label: "定义运维动作", Description: "把运维规则落实为可执行动作，例如“重启后端：docker restart api，仅在没有运行中任务时允许”。guard=no_running_tasks 时执行前会检查业务任务（可用 guard_group 限定任务分组）。动作也会显示为项目页上的按钮。",
		Parameters: obj(map[string]any{"id": pStr("更新时传"), "project_id": pStr("项目 ID"), "name": pStr("动作名"), "description": pStr("说明"), "target": pStr("local 或服务器 ID"), "command": pStr("shell 命令"), "guard": pEnum("前置条件", "none", "no_running_tasks"), "guard_group": pStr("只检查该分组任务")}, "project_id", "name", "target", "command")},
	{Name: "ph_run_action", Label: "执行运维动作", Description: "执行一个运维动作。会先检查前置条件，不满足时拒绝执行并返回原因（例如仍有任务在跑）。",
		Parameters: obj(map[string]any{"id": pStr("动作 ID")}, "id")},
	{Name: "ph_notify", Label: "推送通知", Description: "立即向用户已配置的通知渠道（Bark、飞书、钉钉、企业微信、Telegram 等）推送一条消息。",
		Parameters: obj(map[string]any{"title": pStr("标题"), "message": pStr("内容"), "severity": pEnum("级别", "info", "warning", "critical"), "project_id": pStr("关联项目")}, "title", "message")},
	{Name: "ph_delete", Label: "删除对象", Description: "删除一个对象。",
		Parameters: obj(map[string]any{"entity": pEnum("类型", "project", "resource", "server", "collector", "widget", "rule", "action", "channel"), "id": pStr("ID")}, "entity", "id")},
}

// Arg helpers -------------------------------------------------------------------

func aStr(a map[string]any, k string) string {
	switch v := a[k].(type) {
	case string:
		return strings.TrimSpace(v)
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(v)
	}
	return ""
}

func aNum(a map[string]any, k string, def float64) float64 {
	switch v := a[k].(type) {
	case float64:
		return v
	case string:
		if f, err := strconv.ParseFloat(v, 64); err == nil {
			return f
		}
	}
	return def
}

func aBool(a map[string]any, k string, def bool) bool {
	switch v := a[k].(type) {
	case bool:
		return v
	case string:
		return v == "true" || v == "1"
	}
	return def
}

func aHas(a map[string]any, k string) bool { _, ok := a[k]; return ok }

func aStrList(a map[string]any, k string) []string {
	out := []string{}
	switch v := a[k].(type) {
	case []any:
		for _, x := range v {
			if s, ok := x.(string); ok && s != "" {
				out = append(out, s)
			}
		}
	case string:
		for _, s := range strings.Split(v, ",") {
			if s = strings.TrimSpace(s); s != "" {
				out = append(out, s)
			}
		}
	}
	return out
}

func aStrMap(a map[string]any, k string) map[string]string {
	out := map[string]string{}
	m, _ := a[k].(map[string]any)
	for key, v := range m {
		switch x := v.(type) {
		case string:
			out[key] = x
		case float64:
			out[key] = strconv.FormatFloat(x, 'f', -1, 64)
		case bool:
			out[key] = strconv.FormatBool(x)
		default:
			b, _ := json.Marshal(x)
			out[key] = string(b)
		}
	}
	return out
}

func aMap(a map[string]any, k string) map[string]any {
	if m, ok := a[k].(map[string]any); ok {
		return m
	}
	return map[string]any{}
}

func toJSON(v any) string {
	b, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}

var metricRanges = map[string]time.Duration{
	"1h": time.Hour, "6h": 6 * time.Hour, "12h": 12 * time.Hour, "24h": 24 * time.Hour,
	"3d": 3 * 24 * time.Hour, "7d": 7 * 24 * time.Hour, "30d": 30 * 24 * time.Hour,
}

func rangeDur(r string) time.Duration {
	if d := metricRanges[r]; d > 0 {
		return d
	}
	return 24 * time.Hour
}

// Tool execution ---------------------------------------------------------------

// ExecTool runs a host tool on behalf of an agent session.
func (m *AgentManager) ExecTool(ctx context.Context, ls *liveSession, name string, args map[string]any) (string, error) {
	if ls == nil {
		return "", errors.New("缺少 Agent 会话")
	}
	if strings.Contains(aStr(args, "project_id"), "[已隐藏]") {
		return "", errors.New("旧记录中的项目 ID 已失效。调用 ph_overview 不传参数刷新，或使用项目全名。禁止读取状态文件。")
	}
	if pid := aStr(args, "project_id"); pid != "" {
		m.app.Store.Read(func(s *State) {
			if p := findProject(s, pid); p != nil {
				if p.ID != pid {
					args = maps.Clone(args)
					args["project_id"] = p.ID
				}
			}
		})
	}
	out, err := m.execTool(ctx, ls, name, args)
	if err != nil {
		return "", errors.New(m.redact(err.Error()))
	}
	return m.redact(out), nil
}

func (m *AgentManager) execTool(ctx context.Context, ls *liveSession, name string, args map[string]any) (string, error) {
	a := m.app
	st := a.Store
	// Stored commands need their resolved target and command shown before execution.
	if name != "ph_run_action" && name != "ph_run_collector" && name != "ph_upsert_collector" {
		if err := m.approve(ctx, ls, name, args, ""); err != nil {
			return "", err
		}
	}
	switch name {
	case "ph_delivery":
		return a.deliveryAgent(ctx, ls, args)
	case "ph_boards":
		return a.boardTool(args)
	case "ph_monitor_resource", "ph_get_monitor_history":
		var result any
		var err error
		if name == "ph_monitor_resource" {
			result, err = a.monitorResource(ctx, aStr(args, "project_id"), aStr(args, "resource_id"), aStr(args, "server_id"), int(aNum(args, "interval_sec", 0)))
		} else {
			result, err = a.readMonitorHistory(aStr(args, "collector_id"), aStr(args, "range"), 24, 12)
		}
		if err != nil {
			return "", err
		}
		return toJSON(result), nil
	case "ph_get_cdn_usage", "ph_get_resource_usage":
		read := a.readCDNUsage
		if name == "ph_get_resource_usage" {
			read = a.resourceUsage
		}
		usage, err := read(ctx, aStr(args, "project_id"), aStr(args, "resource_id"), aStr(args, "range"))
		if err != nil {
			return "", err
		}
		for k, line := range usage.Series {
			if k != aStr(args, "metric") {
				line.Points = nil
				usage.Series[k] = line
			}
		}
		return toJSON(usage), nil
	case "ph_get_topology", "ph_set_topology":
		id := aStr(args, "project_id")
		if id == "" {
			id = ls.projectID
		}
		var value any
		var err error
		if name == "ph_get_topology" {
			value, err = a.readTopology(id)
		} else {
			value, err = a.writeTopology(id, args)
		}
		if err != nil {
			return "", err
		}
		return toJSON(value), nil
	case "ph_overview":
		pid := aStr(args, "project_id")
		if pid == "" {
			pid = ls.projectID
		}
		if pid == "overview" {
			pid = ""
		}
		return toJSON(a.overviewForAgent(pid)), nil

	case "ph_upsert_project":
		var p Project
		err := st.Write(func(s *State) error {
			var x *Project
			if id := aStr(args, "id"); id != "" {
				x = findProject(s, id)
				if x == nil {
					return fmt.Errorf("项目 %s 不存在", id)
				}
			} else {
				if dup := findProject(s, aStr(args, "name")); dup != nil {
					x = dup
				} else {
					x = &Project{ID: NewID("prj"), CreatedAt: time.Now(), IngestToken: NewSecret("ing_"), Tags: []string{}, Order: len(s.Projects)}
					s.Projects = append(s.Projects, x)
				}
			}
			if v := aStr(args, "name"); v != "" {
				x.Name = v
			}
			if aHas(args, "description") {
				x.Description = aStr(args, "description")
			}
			if aHas(args, "tags") {
				x.Tags = aStrList(args, "tags")
			}
			x.UpdatedAt = time.Now()
			p = *x
			return nil
		})
		if err != nil {
			return "", err
		}
		if ls.projectID == "" && ls.boundProject == "" {
			ls.boundProject = p.ID
		}
		st.Changed("projects", p.ID)
		st.Log(p.ID, "project", "Agent 更新了项目 "+p.Name)
		return toJSON(map[string]any{"id": p.ID, "name": p.Name, "ingestToken": "已生成（在 ph_tasks 中查看接入方式）"}), nil

	case "ph_upsert_resource":
		if name := aStr(args, "container"); name != "" && !validContainerSelector(name) {
			return "", badRequest("请指定容器名或带固定名称片段的通配符，例如 api-bg-*")
		}
		var r Resource
		var detail ResourceDetail
		if aHas(args, "detail") {
			raw, _ := json.Marshal(args["detail"])
			if err := json.Unmarshal(raw, &detail); err != nil {
				return "", badRequest("详情配置格式不正确")
			}
			if err := detail.validate(); err != nil {
				return "", err
			}
		}
		err := st.Write(func(s *State) error {
			if sid := aStr(args, "server_id"); sid != "" {
				sv := findServer(s, sid)
				if sv == nil {
					return badRequest("服务器不存在，请用 ph_get_topology 查询服务器 ID")
				}
				args = maps.Clone(args)
				args["server_id"] = sv.ID
			}
			var x *Resource
			if id := aStr(args, "id"); id != "" {
				x = findResource(s, id)
				if x == nil {
					return fmt.Errorf("资源 %s 不存在", id)
				}
			} else {
				x = &Resource{ID: NewID("res"), CreatedAt: time.Now(), Meta: map[string]string{}}
			}
			if aHas(args, "project_ids") {
				ids := aStrList(args, "project_ids")
				for _, id := range ids {
					if findProject(s, id) == nil {
						return fmt.Errorf("项目 %s 不存在", id)
					}
				}
				x.ProjectIDs = ids
			}
			for k, ptr := range map[string]*string{"kind": &x.Kind, "provider": &x.Provider, "name": &x.Name, "endpoint": &x.Endpoint, "server_id": &x.ServerID, "container": &x.Container, "upstream": &x.Upstream, "notes": &x.Notes} {
				if aHas(args, k) {
					*ptr = aStr(args, k)
				}
			}
			if aHas(args, "meta") {
				x.Meta = aStrMap(args, "meta")
			}
			if aHas(args, "detail") {
				x.Detail = &detail
			}
			if aStr(args, "id") == "" {
				s.Resources = append(s.Resources, x)
			}
			r = *x
			return nil
		})
		if err != nil {
			return "", err
		}
		for _, pid := range r.ProjectIDs {
			st.Changed("resources", pid)
		}
		return toJSON(r), nil

	case "ph_request_server":
		return m.requestServer(ctx, ls, args)

	case "ph_server_exec":
		sv, ok := a.serverCopy(aStr(args, "server_id"))
		if !ok {
			return "", fmt.Errorf("服务器 %s 不存在，先用 ph_request_server 接入", aStr(args, "server_id"))
		}
		res, err := a.SSH.Run(ctx, sv, aStr(args, "command"), time.Duration(aNum(args, "timeout_sec", 60))*time.Second)
		if err != nil && res.ExitCode == 0 {
			return "", err
		}
		out := fmt.Sprintf("exit=%d (%dms)\n--- stdout ---\n%s", res.ExitCode, res.Duration, truncate(res.Stdout, 30000))
		if strings.TrimSpace(res.Stderr) != "" {
			out += "\n--- stderr ---\n" + truncate(res.Stderr, 8000)
		}
		if err != nil {
			out += "\n--- error ---\n" + err.Error()
		}
		return out, nil

	case "ph_server_discover":
		sv, ok := a.serverCopy(aStr(args, "server_id"))
		if !ok {
			return "", fmt.Errorf("服务器不存在")
		}
		return a.discoverServer(ctx, sv)

	case "ph_ask":
		var opts []AskOption
		if list, ok := args["options"].([]any); ok {
			for _, o := range list {
				switch x := o.(type) {
				case map[string]any:
					opts = append(opts, AskOption{Label: aStr(x, "label"), Description: aStr(x, "description")})
				case string:
					opts = append(opts, AskOption{Label: x})
				}
			}
		}
		q := AskQuestion{ID: "q1", Question: aStr(args, "question"), Options: opts, Multi: aBool(args, "multi", false)}
		ans, err := m.askUser(ctx, ls, orDefault(aStr(args, "title"), "需要你确认"), "ask", []AskQuestion{q})
		if err != nil {
			return "", err
		}
		return toJSON(ans), nil

	case "ph_auth_link":
		item := ChatItem{ID: NewID("itm"), Role: "link", At: time.Now(), Link: &LinkInfo{
			URL: aStr(args, "url"), Title: aStr(args, "title"), Provider: aStr(args, "provider"),
			Instructions: aStr(args, "instructions"), UserCode: aStr(args, "user_code"), Relay: aBool(args, "callback_relay", false),
		}}
		m.pushItem(ls, item)
		go a.Alerts.Notify(ls.effectiveProject(), "info", "需要授权："+item.Link.Title, item.Link.URL)
		return "授权卡片已展示给用户（同时推送到了通知渠道）。现在等待 CLI 完成登录：检查 CLI 进程输出或运行其状态命令（如 wrangler whoami / tccli configure list）确认。如用户回复已完成授权即可继续。", nil

	case "ph_upsert_collector":
		return m.upsertCollector(ctx, ls, args)

	case "ph_run_collector":
		c, ok := a.Scheduler.snapshot(aStr(args, "id"))
		if !ok {
			return "", errors.New("采集器不存在")
		}
		if err := checkAgentCollector(c); err != nil {
			return "", err
		}
		if err := m.approve(ctx, ls, name, args, collectorDetails(c)); err != nil {
			return "", err
		}
		res, err := a.Scheduler.runSnapshot(ctx, c)
		if err != nil {
			return "", err
		}
		return toJSON(res), nil

	case "ph_get_widget", "ph_preview_widget", "ph_update_widget_view":
		return a.agentWidget(name, args)

	case "ph_upsert_widget":
		w, err := a.saveWidget(args)
		if err != nil {
			return "", err
		}
		data := a.ResolveWidget(&w)
		if ls.externalTool != "" {
			return toJSON(ResolvedWidget{Widget: &w, Data: data}), nil
		}
		preview := toJSON(data)
		return fmt.Sprintf("组件已保存 id=%s。当前数据预览：\n%s", w.ID, truncate(preview, 3000)), nil

	case "ph_query_metrics":
		pid := aStr(args, "project_id")
		metric := aStr(args, "metric")
		storage := a.agentStorageMetrics(pid)
		if metric == "" {
			names := st.Metrics.Names(pid)
			out := map[string]any{}
			for _, n := range names {
				alias, known := storage[n]
				if p, ok := st.Metrics.Last(pid, orDefault(alias, n)); ok {
					row := map[string]any{"last": p.V, "at": time.Unix(p.T, 0).Format(time.RFC3339)}
					if known && alias == "" {
						row["usage"] = "单盘明细，不参与默认健康判定"
					}
					out[n] = row
				}
			}
			return toJSON(out), nil
		}
		pts := st.Metrics.Query(pid, orDefault(storage[metric], metric), time.Now().Add(-rangeDur(aStr(args, "range"))), 60)
		if len(pts) == 0 {
			return "该时间段没有数据", nil
		}
		mn, mx, sum := pts[0].V, pts[0].V, 0.0
		for _, p := range pts {
			if p.V < mn {
				mn = p.V
			}
			if p.V > mx {
				mx = p.V
			}
			sum += p.V
		}
		return toJSON(map[string]any{"count": len(pts), "min": mn, "max": mx, "avg": sum / float64(len(pts)), "last": pts[len(pts)-1].V, "points": pts}), nil

	case "ph_push_metrics":
		pid := aStr(args, "project_id")
		count := 0
		if aHas(args, "history") {
			var err error
			count, err = a.importMetricHistory(pid, args["history"])
			if err != nil {
				return "", err
			}
		}
		vals := map[string]float64{}
		for k, v := range aMap(args, "metrics") {
			if f, ok := v.(float64); ok {
				vals[k] = f
				st.Metrics.Add(pid, k, time.Now(), f)
			}
		}
		if len(vals) > 0 {
			a.Alerts.EvaluateRules(pid, vals)
		}
		st.Changed("metrics", pid)
		if count > 0 {
			return fmt.Sprintf("已写入 %d 个当前值、%d 个历史点", len(vals), count), nil
		}
		return fmt.Sprintf("已写入 %d 个指标", len(vals)), nil

	case "ph_upsert_alert_rule":
		var r AlertRule
		err := st.Write(func(s *State) error {
			var x *AlertRule
			if id := aStr(args, "id"); id != "" {
				for _, y := range s.Rules {
					if y.ID == id {
						x = y
					}
				}
				if x == nil {
					return fmt.Errorf("规则 %s 不存在", id)
				}
			} else {
				x = &AlertRule{ID: NewID("rul"), Enabled: true}
				s.Rules = append(s.Rules, x)
			}
			x.ProjectID = orDefault(aStr(args, "project_id"), x.ProjectID)
			x.Name = orDefault(aStr(args, "name"), x.Name)
			x.Metric = orDefault(aStr(args, "metric"), x.Metric)
			x.Op = orDefault(aStr(args, "op"), x.Op)
			if aHas(args, "threshold") {
				x.Threshold = aNum(args, "threshold", 0)
			}
			x.For = int(aNum(args, "for", float64(x.For)))
			x.Severity = orDefault(aStr(args, "severity"), orDefault(x.Severity, "warning"))
			r = *x
			return nil
		})
		if err != nil {
			return "", err
		}
		st.Changed("rules", r.ProjectID)
		return toJSON(r), nil

	case "ph_memory":
		if aStr(args, "scope") == "global" {
			return m.globalMemoryTool(ls, args)
		}
		if scope := aStr(args, "scope"); scope != "" && scope != "project" {
			return "", errors.New("记忆范围应为 project 或 global")
		}
		return m.memoryTool(ctx, args)

	case "ph_tasks":
		pid := aStr(args, "project_id")
		status := aStr(args, "status")
		limit := int(aNum(args, "limit", 30))
		var tasks []Task
		st.Read(func(s *State) {
			for i := len(s.Tasks) - 1; i >= 0 && len(tasks) < limit; i-- {
				t := s.Tasks[i]
				if t.ProjectID == pid && (status == "" || t.Status == status) {
					tasks = append(tasks, *t)
				}
			}
		})
		running := a.RunningTasks(pid, "")
		base := a.PublicURL()
		return toJSON(map[string]any{
			"running": len(running), "recent": tasks,
			"ingest": map[string]any{
				"url":          base + "/api/ingest/" + pid + "/tasks",
				"header":       "Authorization: Bearer $PILOTHOUSE_INGEST_TOKEN",
				"instructions": "在项目的「业务任务」页复制上报密钥，将其写入业务系统的 PILOTHOUSE_INGEST_TOKEN 环境变量。请勿粘贴到对话中。",
				"example":      `curl -X POST ` + base + `/api/ingest/` + pid + `/tasks -H "Authorization: Bearer $PILOTHOUSE_INGEST_TOKEN" -H "Content-Type: application/json" -d '{"externalId":"run-001","name":"日报生成","status":"running"}'`,
				"status":       "queued | running | success | failed | cancelled（失败会立即推送告警）",
				"metrics":      base + "/api/ingest/" + pid + "/metrics  body: {\"metrics\":{\"name\":1.0}}",
			},
		}), nil

	case "ph_upsert_action":
		var act Action
		err := st.Write(func(s *State) error {
			var x *Action
			if id := aStr(args, "id"); id != "" {
				for _, y := range s.Actions {
					if y.ID == id {
						x = y
					}
				}
				if x == nil {
					return fmt.Errorf("动作 %s 不存在", id)
				}
			} else {
				x = &Action{ID: NewID("act"), CreatedAt: time.Now(), Guard: "none"}
				s.Actions = append(s.Actions, x)
			}
			for k, ptr := range map[string]*string{"project_id": &x.ProjectID, "name": &x.Name, "description": &x.Description, "target": &x.Target, "command": &x.Command, "guard": &x.Guard, "guard_group": &x.GuardGroup} {
				if aHas(args, k) {
					*ptr = aStr(args, k)
				}
			}
			act = *x
			return nil
		})
		if err != nil {
			return "", err
		}
		st.Changed("actions", act.ProjectID)
		return toJSON(act), nil

	case "ph_run_action":
		act, ok := a.actionSnapshot(aStr(args, "id"))
		if !ok {
			return "", errors.New("动作不存在")
		}
		if err := checkAgentCommand(act.Command); err != nil {
			return "", err
		}
		detail := fmt.Sprintf("%s\n目标 %s\n%s", act.Name, orDefault(act.Target, "local"), act.Command)
		if err := m.approve(ctx, ls, name, args, detail); err != nil {
			return "", err
		}
		res, err := a.runAction(ctx, act, "agent")
		if err != nil {
			return "", err
		}
		return res, nil

	case "ph_notify":
		pid := orDefault(aStr(args, "project_id"), ls.effectiveProject())
		sent, failed := a.Alerts.Notify(pid, orDefault(aStr(args, "severity"), "info"), aStr(args, "title"), aStr(args, "message"))
		return toJSON(map[string]int{"sent": sent, "failed": failed}), nil
	case "ph_get_channel", "ph_upsert_channel", "ph_test_channel":
		return a.channelTool(ctx, name, args)
	case "ph_delete":
		return a.DeleteEntity(aStr(args, "entity"), aStr(args, "id"))
	}
	return "", fmt.Errorf("unknown tool %s", name)
}

func collectorDetails(c Collector) string {
	return toJSON(map[string]any{"id": c.ID, "project": c.ProjectID, "name": c.Name, "type": c.Type, "config": c.Config, "interval": c.Interval, "enabled": c.Enabled, "prefix": c.MetricPrefix, "resource": c.ResourceID, "failAfter": c.FailAfter})
}

func proposeCollector(s *State, args map[string]any) (proposed Collector, previous string, err error) {
	pid := aStr(args, "project_id")
	if findProject(s, pid) == nil {
		return Collector{}, "", fmt.Errorf("项目 %s 不存在", pid)
	}
	if cid := aStr(args, "id"); cid != "" {
		x := findCollector(s, cid)
		if x == nil {
			return Collector{}, "", fmt.Errorf("采集器 %s 不存在", cid)
		}
		previous = collectorDetails(*x)
		proposed = *x
		proposed.Config = copyMap(x.Config)
	} else {
		proposed = Collector{ID: NewID("col"), CreatedAt: time.Now(), Enabled: true, Interval: s.Settings.DefaultInterval, FailAfter: probeAttempts, Config: map[string]string{}, LastStatus: StatusUnknown}
	}
	x := &proposed
	previousType := x.Type
	x.ProjectID = pid
	for k, ptr := range map[string]*string{"resource_id": &x.ResourceID, "name": &x.Name, "type": &x.Type, "metric_prefix": &x.MetricPrefix} {
		if aHas(args, k) {
			*ptr = aStr(args, k)
		}
	}
	if aHas(args, "resource_id") && x.ResourceID != "" {
		r := findResource(s, x.ResourceID)
		if r == nil || !contains(r.ProjectIDs, pid) {
			return Collector{}, "", errors.New("关联资源无效，请先用 ph_get_topology 查询当前项目的资源 ID")
		}
	}
	if aHas(args, "interval_sec") {
		x.Interval = int(aNum(args, "interval_sec", 300))
	}
	if aHas(args, "fail_after") {
		x.FailAfter = max(probeAttempts, int(aNum(args, "fail_after", probeAttempts)))
	}
	if aHas(args, "enabled") {
		x.Enabled = aBool(args, "enabled", true)
	}
	if aHas(args, "config") {
		cfg := aStrMap(args, "config")
		raw, present := cfg["retryDelays"]
		// A schedule-only change should not require an Agent to copy credentials.
		if previous != "" && present && len(cfg) == 1 && x.Type == previousType {
			x.Config["retryDelays"] = raw
		} else {
			if !present && x.Type != "push" && x.Config["retryDelays"] != "" {
				cfg["retryDelays"] = x.Config["retryDelays"]
			}
			x.Config = cfg
		}
	}
	if x.Config["retryDelays"] == "" {
		delete(x.Config, "retryDelays")
	} else if x.Type == "push" {
		return Collector{}, "", errors.New("push 采集器不主动检测，不能设置 retryDelays")
	} else if _, ok := retrySchedule(x.Config["retryDelays"], 0); !ok {
		return Collector{}, "", errors.New("config.retryDelays 需要三个以逗号分隔的正整数秒数，例如 10,30,60")
	}
	if (x.Type == "server" || x.Type == "docker" || x.Type == "ssh_command") && findServer(s, x.Config["serverId"]) == nil {
		return Collector{}, "", fmt.Errorf("config.serverId=%q 不是已接入的服务器", x.Config["serverId"])
	}
	if x.Type == "docker" && !validContainerSelector(x.Config["container"]) {
		return Collector{}, "", errors.New("config.container 需要容器名或带固定名称片段的通配符，例如 api-bg-*")
	}
	return proposed, previous, nil
}

func (m *AgentManager) upsertCollector(ctx context.Context, ls *liveSession, args map[string]any) (string, error) {
	a := m.app
	var proposed Collector
	var previous string
	var err error
	a.Store.Read(func(s *State) {
		proposed, previous, err = proposeCollector(s, args)
	})
	if err != nil {
		return "", err
	}
	if err := checkAgentCollector(proposed); err != nil {
		return "", err
	}
	// The authenticated one-click monitor endpoint supplies a fixed server
	// collector. Agent-suggested changes always go through the approval gate.
	if ls == nil {
		if proposed.Type != "server" || previous != "" {
			return "", errors.New("缺少审批会话")
		}
	} else if err := m.approve(ctx, ls, "ph_upsert_collector", args, collectorDetails(proposed)); err != nil {
		return "", err
	}
	id := proposed.ID
	err = a.Store.Write(func(st *State) error {
		if findProject(st, proposed.ProjectID) == nil {
			return errors.New("项目不存在")
		}
		saved := proposed
		saved.Config = copyMap(proposed.Config)
		if previous == "" {
			st.Collectors = append(st.Collectors, &saved)
			return nil
		}
		current := findCollector(st, id)
		if current == nil || collectorDetails(*current) != previous {
			return errors.New("采集器在审批期间发生变化，请重试")
		}
		current.ProjectID, current.ResourceID, current.Name, current.Type = saved.ProjectID, saved.ResourceID, saved.Name, saved.Type
		current.Interval, current.Enabled, current.MetricPrefix, current.Config, current.FailAfter = saved.Interval, saved.Enabled, saved.MetricPrefix, saved.Config, saved.FailAfter
		return nil
	})
	if err != nil {
		return "", err
	}
	a.Store.Changed("collectors", proposed.ProjectID)
	if proposed.Type == "push" {
		return toJSON(map[string]any{"id": id, "note": "push 类型不主动采集；用 ph_tasks 查看 ingest 地址"}), nil
	}
	res, _ := a.Scheduler.runSnapshot(ctx, proposed)
	return toJSON(map[string]any{"id": id, "firstRun": res}), nil
}

func (m *AgentManager) memoryTool(ctx context.Context, args map[string]any) (string, error) {
	a := m.app
	pid := aStr(args, "project_id")
	op := aStr(args, "op")
	var mem string
	var found bool
	a.Store.Read(func(s *State) {
		if p := findProject(s, pid); p != nil {
			mem, found = p.Memory, true
		}
	})
	if !found {
		return "", fmt.Errorf("项目 %s 不存在", pid)
	}
	content := aStr(args, "content")
	var src *MemorySource
	switch op {
	case "get":
		if mem == "" {
			return "（项目记忆为空）", nil
		}
		return mem, nil
	case "set":
		mem = content
	case "append":
		if mem != "" {
			mem += "\n\n"
		}
		mem += content
	case "import":
		path := aStr(args, "path")
		serverID := aStr(args, "server_id")
		var text string
		if serverID == "" || serverID == "local" {
			b, err := os.ReadFile(path)
			if err != nil {
				return "", err
			}
			text = string(b)
		} else {
			sv, ok := a.serverCopy(serverID)
			if !ok {
				return "", fmt.Errorf("服务器不存在")
			}
			res, err := a.SSH.Run(ctx, sv, "cat "+shellQuote(path), 30*time.Second)
			if err != nil {
				return "", err
			}
			if res.ExitCode != 0 {
				return "", errors.New(res.Stderr)
			}
			text = res.Stdout
		}
		header := fmt.Sprintf("<!-- source: %s%s -->\n", map[bool]string{true: serverID + ":", false: ""}[serverID != "" && serverID != "local"], path)
		marker := strings.SplitN(header, "\n", 2)[0]
		// replace an earlier import of the same file
		if i := strings.Index(mem, marker); i >= 0 {
			rest := mem[i+len(marker):]
			end := strings.Index(rest, "<!-- source:")
			if end >= 0 {
				mem = mem[:i] + rest[end:]
			} else {
				mem = mem[:i]
			}
		}
		if strings.TrimSpace(mem) != "" {
			mem = strings.TrimRight(mem, "\n") + "\n\n"
		}
		mem += header + text
		src = &MemorySource{Path: path, ServerID: serverID, Bytes: len(text), LoadedAt: time.Now()}
	default:
		return "", fmt.Errorf("未知 op %s", op)
	}
	_ = a.Store.Write(func(s *State) error {
		if p := findProject(s, pid); p != nil {
			p.Memory = mem
			p.UpdatedAt = time.Now()
			if src != nil {
				kept := p.MemorySources[:0]
				for _, x := range p.MemorySources {
					if !(x.Path == src.Path && x.ServerID == src.ServerID) {
						kept = append(kept, x)
					}
				}
				p.MemorySources = append(kept, *src)
			}
		}
		return nil
	})
	a.Store.Changed("memory", pid)
	a.Store.Log(pid, "memory", "项目记忆已更新")
	return fmt.Sprintf("项目记忆已更新（%d 字）。请把其中可执行的规则（如重启条件）用 ph_upsert_action 落实为带 guard 的动作。", len([]rune(mem))), nil
}

// RunAction executes a runbook action after checking its guard.
func (a *App) RunAction(ctx context.Context, id, by string) (string, error) {
	act, ok := a.actionSnapshot(id)
	if !ok {
		return "", fmt.Errorf("动作 %s 不存在", id)
	}
	return a.runAction(ctx, act, by)
}
func (a *App) actionSnapshot(id string) (Action, bool) {
	var act Action
	var ok bool
	a.Store.Read(func(s *State) {
		for _, x := range s.Actions {
			if x.ID == id {
				act, ok = *x, true
			}
		}
	})
	return act, ok
}
func (a *App) runAction(ctx context.Context, act Action, by string) (string, error) {
	id := act.ID
	if act.Guard == "no_running_tasks" {
		running := a.RunningTasks(act.ProjectID, act.GuardGroup)
		if len(running) > 0 {
			names := []string{}
			for i, t := range running {
				if i >= 8 {
					break
				}
				names = append(names, fmt.Sprintf("%s(%s %.0f%%)", orDefault(t.Name, t.ExternalID), t.Status, t.Progress))
			}
			return fmt.Sprintf("拒绝执行「%s」：仍有 %d 个任务未结束：%s。等任务结束后再试。", act.Name, len(running), strings.Join(names, "、")), nil
		}
	}
	var res ExecResult
	var err error
	if act.Target == "" || act.Target == "local" {
		res, err = RunLocal(ctx, act.Command, 5*time.Minute, nil)
	} else {
		sv, found := a.serverCopy(act.Target)
		if !found {
			return "", fmt.Errorf("服务器 %s 不存在", act.Target)
		}
		res, err = a.SSH.Run(ctx, sv, act.Command, 5*time.Minute)
	}
	result := fmt.Sprintf("exit=%d\n%s", res.ExitCode, truncate(res.Stdout+res.Stderr, 8000))
	if err != nil {
		result += "\n" + err.Error()
	}
	now := time.Now()
	_ = a.Store.Write(func(s *State) error {
		for _, x := range s.Actions {
			if x.ID == id {
				x.LastRun = &now
				x.LastResult = truncate(result, 2000)
			}
		}
		return nil
	})
	a.Store.Log(act.ProjectID, "action", fmt.Sprintf("%s执行了「%s」(exit %d)", map[string]string{"agent": "Agent ", "user": "你"}[by], act.Name, res.ExitCode))
	a.Store.Changed("actions", act.ProjectID)
	return result, nil
}

// DeleteEntity removes an object by kind.
func (a *App) DeleteEntity(entity, id string) (string, error) {
	var pid string
	found := false
	err := a.Store.Write(func(s *State) error {
		switch entity {
		case "project":
			out := s.Projects[:0]
			for _, p := range s.Projects {
				if p.ID == id {
					found = true
					continue
				}
				out = append(out, p)
			}
			s.Projects = out
			if found {
				delete(s.Delivery, id)
				pid = id
				ws := s.Widgets[:0]
				for _, w := range s.Widgets {
					if w.ProjectID != id {
						ws = append(ws, w)
					}
				}
				s.Widgets = ws
				cs := s.Collectors[:0]
				for _, c := range s.Collectors {
					if c.ProjectID != id {
						cs = append(cs, c)
					} else {
						delete(s.ProbeLogs, c.ID)
						delete(s.ServiceDays, c.ID)
					}
				}
				s.Collectors = cs
				boards := s.SharedBoards[:0]
				for _, b := range s.SharedBoards {
					if b.ProjectID != id {
						boards = append(boards, b)
					}
				}
				s.SharedBoards = boards
				rs := s.Resources[:0]
				for _, r := range s.Resources {
					r.ProjectIDs = removeString(r.ProjectIDs, id)
					if len(r.ProjectIDs) > 0 {
						rs = append(rs, r)
					}
				}
				s.Resources = rs
			}
		case "resource":
			out := s.Resources[:0]
			for _, r := range s.Resources {
				if r.ID == id {
					found = true
					if len(r.ProjectIDs) > 0 {
						pid = r.ProjectIDs[0]
					}
					continue
				}
				out = append(out, r)
			}
			s.Resources = out
		case "server":
			if id == "local" {
				return errors.New("本机服务器不能删除")
			}
			out := s.Servers[:0]
			for _, x := range s.Servers {
				if x.ID == id {
					found = true
					continue
				}
				out = append(out, x)
			}
			s.Servers = out
		case "channel":
			out := s.Channels[:0]
			for _, ch := range s.Channels {
				if ch.ID == id {
					found = true
					continue
				}
				out = append(out, ch)
			}
			s.Channels = out
		case "collector":
			delete(s.ProbeLogs, id)
			delete(s.ServiceDays, id)
			out := s.Collectors[:0]
			for _, x := range s.Collectors {
				if x.ID == id {
					found, pid = true, x.ProjectID
					continue
				}
				out = append(out, x)
			}
			s.Collectors = out
		case "widget":
			out := s.Widgets[:0]
			for _, x := range s.Widgets {
				if x.ID == id {
					found, pid = true, x.ProjectID
					continue
				}
				out = append(out, x)
			}
			s.Widgets = out
		case "rule":
			out := s.Rules[:0]
			for _, x := range s.Rules {
				if x.ID == id {
					found, pid = true, x.ProjectID
					continue
				}
				out = append(out, x)
			}
			s.Rules = out
		case "action":
			out := s.Actions[:0]
			for _, x := range s.Actions {
				if x.ID == id {
					found, pid = true, x.ProjectID
					continue
				}
				out = append(out, x)
			}
			s.Actions = out
		default:
			return fmt.Errorf("未知类型 %s", entity)
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if !found {
		return "", fmt.Errorf("%s %s 不存在", entity, id)
	}
	if entity == "project" {
		a.Store.Metrics.DeleteProject(id)
	}
	if entity == "server" {
		a.SSH.Drop(id)
	}
	a.Store.Changed(entity+"s", pid)
	return "已删除", nil
}

// discoverServer gathers facts and docker containers.
func (a *App) discoverServer(ctx context.Context, sv Server) (string, error) {
	script := `export LC_ALL=C
echo "@@os"; (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -sr
echo "@@kernel"; uname -r
echo "@@arch"; uname -m
echo "@@hostname"; hostname
echo "@@cpus"; nproc
echo "@@mem"; free -m 2>/dev/null | sed -n 2p
echo "@@disk"; df -hP -x tmpfs -x devtmpfs -x overlay -x squashfs 2>/dev/null
echo "@@docker"; docker ps -a --format '{{.Names}}|{{.Image}}|{{.State}}|{{.Status}}|{{.Ports}}' 2>&1 | head -80
echo "@@compose"; docker compose ls 2>/dev/null | head -30
echo "@@listen"; (ss -tlnpH 2>/dev/null || netstat -tlnp 2>/dev/null) | head -40
echo "@@services"; systemctl list-units --type=service --state=running --no-legend 2>/dev/null | awk '{print $1}' | grep -vE '^(systemd|dbus|getty|user@|cron|rsyslog|ssh|polkit|networkd|snapd|unattended|multipathd|serial-getty)' | head -40
echo "@@end"`
	res, err := a.SSH.Run(ctx, sv, script, 60*time.Second)
	if err != nil {
		return "", err
	}
	sec := splitSections(res.Stdout)
	first := func(k string) string {
		if len(sec[k]) > 0 {
			return strings.TrimSpace(sec[k][0])
		}
		return ""
	}
	facts := map[string]string{"os": first("os"), "kernel": first("kernel"), "arch": first("arch"), "hostname": first("hostname"), "cpus": first("cpus")}
	if f := strings.Fields(first("mem")); len(f) >= 2 {
		facts["memMb"] = f[1]
	}
	var containers []map[string]string
	for _, l := range sec["docker"] {
		p := strings.Split(l, "|")
		if len(p) >= 4 {
			c := map[string]string{"name": p[0], "image": p[1], "state": p[2], "status": p[3]}
			if len(p) >= 5 {
				c["ports"] = p[4]
			}
			containers = append(containers, c)
		}
	}
	facts["containers"] = strconv.Itoa(len(containers))
	now := time.Now()
	_ = a.Store.Write(func(s *State) error {
		if x := findServer(s, sv.ID); x != nil {
			if x.Facts == nil {
				x.Facts = map[string]string{}
			}
			for k, v := range facts {
				if v != "" {
					x.Facts[k] = v
				}
			}
			x.LastSeen = &now
			if x.Status == StatusUnknown || x.Status == StatusDown {
				x.Status = StatusOK
			}
			x.LastError = ""
		}
		return nil
	})
	a.Store.Changed("servers", "")
	dockerNote := ""
	if len(sec["docker"]) > 0 && len(containers) == 0 {
		dockerNote = strings.Join(sec["docker"], "\n")
	}
	return toJSON(map[string]any{
		"facts": facts, "disks": sec["disk"], "containers": containers, "dockerNote": dockerNote,
		"compose": sec["compose"], "listening": sec["listen"], "services": sec["services"],
	}), nil
}

// overviewForAgent builds a compact JSON view of state for the model.
func (a *App) overviewForAgent(projectID string) any {
	var out any
	a.Store.Read(func(s *State) {
		if projectID != "" {
			p := findProject(s, projectID)
			if p == nil {
				out = map[string]any{"error": "项目不存在", "projects": projectNames(s)}
				return
			}
			sum := summarize(s, p)
			var widgets, rules, actions []map[string]any
			for _, w := range s.Widgets {
				if w.ProjectID == p.ID {
					widgets = append(widgets, map[string]any{"id": w.ID, "title": w.Title, "type": w.Type, "size": w.Size, "pinned": w.Pinned, "order": w.Order, "updatedAt": w.UpdatedAt, "config": w.Config})
				}
			}
			for _, r := range s.Rules {
				if r.ProjectID == p.ID {
					rules = append(rules, map[string]any{"id": r.ID, "name": r.Name, "metric": r.Metric, "op": r.Op, "threshold": r.Threshold, "enabled": r.Enabled, "severity": r.Severity, "for": r.For})
				}
			}
			for _, x := range s.Actions {
				if x.ProjectID == p.ID {
					actions = append(actions, map[string]any{"id": x.ID, "name": x.Name, "target": x.Target, "command": x.Command, "guard": x.Guard})
				}
			}
			var cols []map[string]any
			for _, c := range s.Collectors {
				if c.ProjectID == p.ID {
					cols = append(cols, map[string]any{"id": c.ID, "name": c.Name, "type": c.Type, "interval": c.Interval, "prefix": c.MetricPrefix, "config": c.Config, "status": c.LastStatus, "message": c.LastMessage, "enabled": c.Enabled, "lastRun": c.LastRun})
				}
			}
			mem := p.Memory
			out = map[string]any{
				"project":      map[string]any{"id": p.ID, "name": p.Name, "description": p.Description, "tags": p.Tags},
				"activeHealth": projectHealth(s, sum), "status": sum.Status, "openAlerts": sum.OpenAlerts, "tasks24h": sum.Tasks24h,
				"resources": sum.Resources, "collectors": cols, "widgets": widgets, "rules": rules, "actions": actions,
				"metrics":       a.Store.Metrics.Names(p.ID),
				"memory":        truncate(mem, 6000),
				"memorySources": p.MemorySources,
			}
			return
		}
		var projects []map[string]any
		for _, p := range s.Projects {
			sum := summarize(s, p)
			projects = append(projects, map[string]any{"id": p.ID, "name": p.Name, "status": sum.Status, "resources": len(sum.Resources), "collectors": len(sum.Collectors), "openAlerts": sum.OpenAlerts})
		}
		var servers []map[string]any
		for _, sv := range s.Servers {
			servers = append(servers, map[string]any{"id": sv.ID, "name": sv.Name, "host": sv.Host, "status": sv.Status, "facts": sv.Facts})
		}
		var channels []string
		for _, c := range s.Channels {
			if c.Enabled {
				channels = append(channels, c.Type+":"+c.Name)
			}
		}
		var overview []map[string]any
		for _, w := range s.Widgets {
			if w.ProjectID == "" {
				overview = append(overview, map[string]any{"id": w.ID, "title": w.Title, "type": w.Type})
			}
		}
		out = map[string]any{"projects": projects, "servers": servers, "notifyChannels": channels, "overviewWidgets": overview}
	})
	return out
}

func projectNames(s *State) []string {
	var out []string
	for _, p := range s.Projects {
		out = append(out, p.ID+" "+p.Name)
	}
	sort.Strings(out)
	return out
}

// RelayCallback performs the GET a CLI expects on its localhost OAuth callback.
func RelayCallback(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if !(strings.HasPrefix(raw, "http://localhost") || strings.HasPrefix(raw, "http://127.0.0.1") || strings.HasPrefix(raw, "http://[::1]")) {
		return "", errors.New("只能转发 localhost / 127.0.0.1 回调地址")
	}
	client := &http.Client{Timeout: 20 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 5 {
			return errors.New("too many redirects")
		}
		return nil
	}}
	resp, err := client.Get(raw)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	return fmt.Sprintf("HTTP %d %s", resp.StatusCode, truncate(stripTags(string(body)), 300)), nil
}

func stripTags(s string) string {
	var b strings.Builder
	in := false
	for _, r := range s {
		switch {
		case r == '<':
			in = true
		case r == '>':
			in = false
		case !in:
			b.WriteRune(r)
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

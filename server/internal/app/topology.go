package app

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"strings"
	"time"
)

// The diagram belongs to a project's resources widget. It never changes
// the deployment or another project's view of a shared resource.
type topologyGroup struct {
	Name        string   `json:"name"`
	EntryLabel  string   `json:"entry_label,omitempty"`
	ResourceIDs []string `json:"resource_ids"`
	Legacy      bool     `json:"legacy,omitempty"`
	Traffic     string   `json:"traffic_metric,omitempty"`
	Requests    string   `json:"requests_metric,omitempty"`
}
type topologyLink struct {
	From  string `json:"from"`
	To    string `json:"to"`
	Label string `json:"label,omitempty"`
}
type topologyConfig struct {
	Groups      []topologyGroup `json:"groups"`
	Links       []topologyLink  `json:"links"`
	ShowOrigins bool            `json:"show_origins,omitempty"`
	Daily       bool            `json:"daily_totals,omitempty"`
	Unit        string          `json:"traffic_unit,omitempty"`
}

var topologyTools = []ToolDef{
	{Name: "ph_get_resource_usage", Label: "查询资源详情", Description: "按项目和资源 ID 查询通用详情。省略 range 和 metric 先读取 ranges、metrics 及汇总，再用返回的范围、指标名读取曲线。", Parameters: obj(map[string]any{"project_id": pStr("项目 ID"), "resource_id": pStr("资源 ID"), "range": pStr("返回的 ranges 中的一项"), "metric": pStr("返回的 metrics 中的指标名")}, "project_id", "resource_id")},
	{Name: "ph_get_cdn_usage", Label: "查看 CDN 用量", Description: "直接按单个域名查询多吉云 CDN 或 EdgeOne 的流量、峰值带宽和请求数。多吉云还提供流量命中率，EdgeOne 还提供入站字节。默认北京时间今日。先读取 ranges 确认可选时段，多吉云最长支持 30 天。缺失值不可当成零。", Parameters: obj(map[string]any{"project_id": pStr("项目 ID"), "resource_id": pStr("CDN 或 EdgeOne 前端、域名资源 ID"), "range": pEnum("今日、昨日和过去 24 小时按五分钟，近 7 天和近 30 天按小时", "today", "yesterday", "24h", "7d", "30d"), "metric": pEnum("可选，指定要读取的曲线，省略时只返回汇总", "traffic", "bandwidth", "request", "flux_hitrate", "inbound")}, "project_id", "resource_id")},
	{Name: "ph_monitor_resource", Label: "启用资源监控", Description: "按用户要求为已有容器或服务器启用监控，重复调用复用采集器。resource_id 和 server_id 二选一。服务器采集内存、CPU、全部分区、项目卷及网络，容器采集 CPU、内存、流量等。使用 ph_get_topology 查 ID。", Parameters: obj(map[string]any{
		"project_id": pStr("项目 ID 或名称"), "resource_id": pStr("要监控的容器资源 ID"), "server_id": pStr("要监控的服务器 ID"), "interval_sec": pNum("采样秒数，新增默认 300")}, "project_id")},
	{Name: "ph_get_monitor_history", Label: "查询资源历史与采集日志", Description: "查询已有服务器或容器的采集日志、分盘信息、当前用量以及历史折线数据。只读。activeHealth 是当前采集结论，logs 是历史记录。不要把历史 warn 或分盘占用当成当前告警。采样点最多 24 个，日志最近 12 条，完整指标请用 ph_query_metrics。", Parameters: obj(map[string]any{
		"collector_id": pStr("从 ph_get_topology 获得的采集器 ID"), "range": pEnum("时间范围", "1h", "6h", "12h", "24h", "3d", "7d", "30d")}, "collector_id")},
	{Name: "ph_get_topology", Label: "读取项目架构", Description: "读取已有服务器及项目的真实资源 ID、服务器归属、端点、已有关系图、分组和可用指标。先读取，再按需调用 ph_set_topology 保存完整架构图。", Parameters: obj(map[string]any{"project_id": pStr("项目 ID 或名称")}, "project_id")},
	{Name: "ph_set_topology", Label: "保存项目架构与流量图", Description: "用现有资源 ID 保存完整项目架构和流量趋势，重复调用更新同一张图。先用 ph_get_topology 查 ID、已有图和指标；保留未要求修改的关系。links 为完整有向边列表，可分叉、汇聚、跨组。仅展示分组或边中引用的资源。并行入口各用一组，两个服务分别指向同一数据库，直连服务不虚构域名。只更新面板，不会修改真实服务。", Parameters: obj(map[string]any{
		"project_id": pStr("项目 ID 或名称"),
		"groups": map[string]any{"type": "array", "items": obj(map[string]any{
			"name": pStr("分组名称，例如主客户端"), "entry_label": pStr("入口说明，如多吉云 CDN、微信直连"), "resource_ids": pStrList("项目中的资源 ID"), "legacy": pBool("是否旧版架构"),
			"traffic_metric": pStr("已采集的本组流量指标名，各组使用相同单位，不能使用全账号数据"), "requests_metric": pStr("本组请求次数指标名"),
		}, "name", "resource_ids")},
		"links":        map[string]any{"type": "array", "items": obj(map[string]any{"from": pStr("调用方资源 ID"), "to": pStr("被调用方资源 ID"), "label": pStr("关系说明，例如回源、读写、调用")}, "from", "to")},
		"show_origins": pBool("在 CDN 与应用之间展示资源 meta.source 中的实际回源地址"), "daily_totals": pBool("采集值是否为当日累计快照"), "traffic_unit": pStr("流量指标单位，默认 MB"),
	}, "project_id", "groups", "links")},
}

func graphWidget(s *State, pid string) *Widget {
	var first *Widget
	for _, w := range s.Widgets {
		if w.ProjectID != pid || w.Type != "resources" {
			continue
		}
		if w.Config["topology"] != nil {
			return w
		}
		if first == nil {
			first = w
		}
	}
	return first
}

// Project-specific links take precedence over the legacy single-hop field.
// Never change the underlying resource, which may be shared across projects.
func projectResources(s *State, pid string) []*Resource {
	var graph topologyConfig
	if w := graphWidget(s, pid); w != nil && w.Config["topology"] != nil {
		b, _ := json.Marshal(w.Config["topology"])
		if json.Unmarshal(b, &graph) != nil {
			graph = topologyConfig{}
		}
	}
	next := make(map[string]string)
	for _, edge := range graph.Links {
		if _, exists := next[edge.From]; exists {
			next[edge.From] = ""
		} else {
			next[edge.From] = edge.To
		}
	}
	var resources []*Resource
	for _, r := range s.Resources {
		if !contains(r.ProjectIDs, pid) {
			continue
		}
		if graph.Links != nil {
			view := *r
			view.Upstream = next[r.ID]
			resources = append(resources, &view)
		} else {
			resources = append(resources, r)
		}
	}
	return resources
}

func (a *App) readTopology(id string) (any, error) {
	var out map[string]any
	a.Store.Read(func(s *State) {
		p := findProject(s, id)
		if p == nil {
			return
		}
		resources := []map[string]any{}
		for _, r := range projectResources(s, p.ID) {
			resources = append(resources, map[string]any{"id": r.ID, "name": r.Name, "kind": r.Kind, "endpoint": r.Endpoint, "provider": r.Provider, "upstream": r.Upstream, "source": r.Meta["source"], "domain_id": r.Meta["domain_id"], "container": r.Container, "server_id": r.ServerID, "detail": r.Detail})
		}
		servers := make([]map[string]string, 0, len(s.Servers))
		for _, sv := range s.Servers {
			servers = append(servers, map[string]string{"id": sv.ID, "name": sv.Name})
		}
		collectors := []map[string]any{}
		for _, c := range s.Collectors {
			if c.ProjectID == p.ID {
				collectors = append(collectors, map[string]any{"id": c.ID, "resource_id": c.ResourceID, "server_id": c.Config["serverId"], "type": c.Type, "prefix": c.MetricPrefix, "enabled": c.Enabled, "status": c.LastStatus})
			}
		}
		out = map[string]any{"project_id": p.ID, "collectors": collectors, "servers": servers, "resources": resources, "metrics": a.Store.Metrics.Names(p.ID)}
		if w := graphWidget(s, p.ID); w != nil {
			out["widget_id"] = w.ID
			out["topology"] = w.Config["topology"]
		}
	})
	if out == nil {
		return nil, notFound("项目不存在")
	}
	return out, nil
}

func (a *App) writeTopology(id string, raw map[string]any) (any, error) {
	b, err := json.Marshal(raw)
	var graph topologyConfig
	if err != nil || json.Unmarshal(b, &graph) != nil || graph.Groups == nil || graph.Links == nil {
		return nil, badRequest("请提供完整 groups 和 links 数组")
	}
	if len(graph.Groups) == 0 && len(graph.Links) == 0 {
		return nil, badRequest("请指定分组或依赖关系")
	}
	var pid, wid string
	var normalized map[string]any
	err = a.Store.Write(func(s *State) error {
		p := findProject(s, id)
		if p == nil {
			return notFound("项目不存在")
		}
		pid = p.ID
		resources := map[string]bool{}
		for _, r := range s.Resources {
			if contains(r.ProjectIDs, pid) {
				resources[r.ID] = true
			}
		}
		metrics := a.Store.Metrics.Names(pid)
		names := map[string]bool{}
		for _, g := range graph.Groups {
			if strings.TrimSpace(g.Name) == "" || names[g.Name] || len(g.ResourceIDs) == 0 {
				return badRequest("分组名须唯一且至少有一个资源")
			}
			names[g.Name] = true
			for _, rid := range g.ResourceIDs {
				if !resources[rid] {
					return badRequest(fmt.Sprintf("资源 %s 不在此项目中", rid))
				}
			}
			for _, m := range []string{g.Traffic, g.Requests} {
				if m != "" && !contains(metrics, m) {
					return badRequest("项目没有采集到指标 " + m)
				}
			}
		}
		seen := map[[2]string]bool{}
		for _, e := range graph.Links {
			k := [2]string{e.From, e.To}
			if !resources[e.From] || !resources[e.To] || e.From == e.To || seen[k] {
				return badRequest("无效或重复的项目连线 " + e.From + " → " + e.To)
			}
			seen[k] = true
		}
		// Use the same JSON types as persisted widget configs before the first restart.
		body, _ := json.Marshal(graph)
		if err := json.Unmarshal(body, &normalized); err != nil {
			return err
		}
		w := graphWidget(s, pid)
		if w == nil {
			w = &Widget{ID: NewID("wdg"), ProjectID: pid, Type: "resources", Title: "项目架构", Size: "xl", Order: len(s.Widgets)}
			s.Widgets = append(s.Widgets, w)
		}
		cfg := maps.Clone(w.Config)
		if cfg == nil {
			cfg = map[string]any{}
		}
		cfg["topology"] = normalized
		w.Config, w.UpdatedAt = cfg, time.Now()
		wid = w.ID
		return nil
	})
	if err != nil {
		return nil, err
	}
	a.Store.Changed("widgets", pid)
	return map[string]any{"project_id": pid, "widget_id": wid, "groups": len(graph.Groups), "links": len(graph.Links), "topology": normalized}, nil
}

func (a *App) handleTopology(w http.ResponseWriter, r *http.Request) (any, error) {
	if r.Method == http.MethodGet {
		return a.readTopology(r.PathValue("id"))
	}
	var in map[string]any
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	return a.writeTopology(r.PathValue("id"), in)
}

// Monitor requests from the UI and the Agent share the same target resolution.
// No caller-supplied command or host credentials are accepted.
func (a *App) monitorContainer(_ http.ResponseWriter, r *http.Request) (any, error) {
	return a.monitorResource(r.Context(), r.PathValue("id"), r.PathValue("resource"), "", 0)
}

func (a *App) monitorResource(ctx context.Context, pid, rid, sid string, interval int) (any, error) {
	if (rid == "") == (sid == "") {
		return nil, badRequest("请指定一个容器资源或一台服务器")
	}
	if interval < 0 {
		return nil, badRequest("采样周期无效")
	}
	var sample Collector
	reused := false
	err := a.Store.Write(func(s *State) error {
		p := findProject(s, pid)
		if p == nil {
			return notFound("项目不存在")
		}
		pid = p.ID
		kind, container, name, prefix := "server", "", "", ""
		if rid != "" {
			x := findResource(s, rid)
			if x == nil || !contains(x.ProjectIDs, pid) {
				return notFound("项目资源不存在")
			}
			if x.ServerID == "" || x.Container == "" || strings.HasPrefix(x.Container, "-") {
				return badRequest("请先指定服务器和容器名")
			}
			sid, container, kind, name, prefix = x.ServerID, x.Container, "docker", x.Name+" 容器资源", "docker."+rid+"."
		}
		sv := findServer(s, sid)
		if sv == nil {
			return notFound("服务器不存在")
		}
		cfg := map[string]any{"serverId": sv.ID}
		if kind == "server" {
			name, prefix = sv.Name+" 健康", "srv."+slug(sv.ID)+"."
		} else {
			cfg["container"] = container
		}
		for _, c := range s.Collectors {
			if c.ProjectID != pid || c.Type != kind || c.Config["serverId"] != sv.ID || c.Config["container"] != container {
				continue
			}
			if rid != "" {
				c.ResourceID = rid
			}
			if interval > 0 {
				c.Interval = interval
			}
			c.Enabled = true
			sample = *c
			sample.Config = copyMap(c.Config)
			reused = true
			return nil
		}
		if interval == 0 {
			interval = 300
		}
		candidate, _, err := proposeCollector(s, map[string]any{
			"project_id": pid, "resource_id": rid, "type": kind, "name": name, "interval_sec": float64(interval),
			"metric_prefix": prefix, "config": cfg,
		})
		if err != nil {
			return badRequest(err.Error())
		}
		sample = candidate
		s.Collectors = append(s.Collectors, &candidate)
		return nil
	})
	if err != nil {
		return nil, err
	}
	a.Store.Changed("collectors", pid)
	first, err := a.Scheduler.runSnapshot(ctx, sample)
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": sample.ID, "metric_prefix": sample.MetricPrefix, "reused": reused, "firstRun": first}, nil
}

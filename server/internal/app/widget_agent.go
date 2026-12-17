package app

import (
	"errors"
	"maps"
	"time"
)

// These tools operate on an individual widget without sending an entire board
// (potentially thousands of samples) to the chat model.
func widgetTools() []ToolDef {
	target := map[string]any{"project_id": pStr("所属项目 ID，首页用 overview"), "id": pStr("现有组件 ID")}
	patch := maps.Clone(target)
	patch["view"] = obj(map[string]any{
		"columns":       pNum("电脑宽度，1 到 12 格"),
		"mobileColumns": pNum("手机宽度，1 或 2 格"),
		"height":        pNum("内容高度，80 到 1200 像素"),
		"miniCode":      pStr("置顶到总控台项目行的小卡片独立 JSX，空字符串恢复原卡片。"),
		"code":          pStr("完整 function Widget({ctx}) JSX。可使用 ctx.TimeChart、Sparkline、Gauge、HourBars 或直接写 React / SVG。空字符串恢复内置渲染。"),
		"inputs": map[string]any{"type": "array", "items": obj(map[string]any{
			"project": pStr("指标所属项目 ID"), "metric": pStr("完整指标名"), "label": pStr("显示名"),
			"factor": pNum("单位换算倍率"), "counter": pEnum("统计口径", "gauge", "total", "daily", "interval"),
			"kind": pEnum("绘图类型", "line", "area", "bar"), "color": pStr("颜色"), "stack": pStr("堆叠分组"),
		}, "metric")},
	})
	patch["reset"] = pBool("先清除已保存的展示代码、布局和附加数据，再应用本次 view，不改原组件数据。")
	patch["expected_updated_at"] = pStr("传入读取时的 updatedAt，避免覆盖其他编辑")
	preview := maps.Clone(patch)
	preview["range"] = pEnum("查看时间范围", "1h", "6h", "12h", "24h", "3d", "7d", "30d")
	return []ToolDef{
		{Name: "ph_get_widget", Label: "读取组件与源码", Description: "读取任意项目或首页的组件列表。指定 id 获取单个组件的完整配置、展示代码、数据绑定与 updatedAt。", Parameters: obj(target, "project_id")},
		{Name: "ph_preview_widget", Label: "预览组件数据", Description: "在已有组件副本上合并 view，解析真实采样。只读，不保存、不执行采集器或 JSX。返回 data 供检查。", Parameters: obj(preview, "project_id", "id", "view")},
		{Name: "ph_update_widget_view", Label: "更新组件代码与布局", Description: "按原 id 局部合并 view，任意组件均可调整 JSX、布局、附加数据。只传要改的字段，inputs 整组替换，原指标、类型、架构、排序不变。建议先读取、预览，再带 expected_updated_at 更新。", Parameters: obj(patch, "project_id", "id", "view")},
	}
}

func (a *App) agentWidget(name string, args map[string]any) (string, error) {
	pid, id := aStr(args, "project_id"), aStr(args, "id")
	if pid == "" {
		return "", errors.New("请传项目 ID 或 overview")
	}
	if pid == "overview" {
		pid = ""
	}
	var w Widget
	list := []map[string]any{}
	var exists bool
	a.Store.Read(func(s *State) {
		exists = pid == "" || findProject(s, pid) != nil
		for _, item := range s.Widgets {
			if item.ProjectID != pid {
				continue
			}
			if id == "" {
				list = append(list, map[string]any{"id": item.ID, "type": item.Type, "title": item.Title, "order": item.Order, "updatedAt": item.UpdatedAt})
			} else if id == item.ID {
				w = *item
				break
			}
		}
	})
	if !exists {
		return "", errors.New("项目不存在")
	}
	if name == "ph_get_widget" && id == "" {
		return toJSON(map[string]any{"widgets": list}), nil
	}
	if w.ID == "" {
		return "", errors.New("此看板没有该组件")
	}
	if name == "ph_get_widget" {
		return toJSON(w), nil
	}
	if stamp := aStr(args, "expected_updated_at"); stamp != "" && stamp != w.UpdatedAt.Format(time.RFC3339Nano) {
		return "", errors.New("组件已更新，请重新读取后再编辑")
	}
	changes, ok := args["view"].(map[string]any)
	if !ok {
		return "", errors.New("请提供 view 对象")
	}
	view := map[string]any{}
	if !aBool(args, "reset", false) {
		maps.Copy(view, aMap(w.Config, "view"))
	}
	maps.Copy(view, changes)
	if err := validateWidgetView(view); err != nil {
		return "", err
	}
	cfg := map[string]any{}
	maps.Copy(cfg, w.Config)
	cfg["view"] = view
	w.Config = cfg
	if name == "ph_preview_widget" {
		return toJSON(ResolvedWidget{Widget: &w, Data: a.resolveWidget(&w, aStr(args, "range"), time.Now())}), nil
	}
	err := a.Store.Write(func(s *State) error {
		current := findWidget(s, id)
		if current == nil || current.ProjectID != pid || !current.UpdatedAt.Equal(w.UpdatedAt) {
			return errors.New("组件已更新，请重新读取后再编辑")
		}
		current.Config = cfg
		current.UpdatedAt = time.Now()
		w = *current
		return nil
	})
	if err != nil {
		return "", err
	}
	a.Store.Changed("widgets", pid)
	return toJSON(w), nil
}

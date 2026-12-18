package app

import (
	"fmt"
	"maps"
	"net/http"
	"time"
)

// UpdatedAt is also the optimistic edit token. Two fast saves can land
// on the same clock tick, especially on Windows.
func (w *Widget) touch() {
	now := time.Now().Round(0)
	if !now.After(w.UpdatedAt) {
		now = w.UpdatedAt.Add(time.Nanosecond)
	}
	w.UpdatedAt = now
}

// Views change rendering and layout independently from the original widget config.
func validateWidgetView(value any) error {
	v, ok := value.(map[string]any)
	if !ok {
		return fmt.Errorf("组件视图必须是对象")
	}
	for key, bounds := range map[string][2]int{"columns": {1, 12}, "mobileColumns": {1, 2}, "height": {80, 1200}} {
		if aHas(v, key) {
			n := cfgNum(v, key, 0)
			if n < float64(bounds[0]) || n > float64(bounds[1]) || n != float64(int(n)) {
				return fmt.Errorf("%s 必须为 %d 到 %d 的整数", key, bounds[0], bounds[1])
			}
		}
	}
	for _, field := range []string{"code", "miniCode"} {
		if code, exists := v[field]; exists {
			if text, ok := code.(string); !ok || len(text) > 128*1024 {
				return fmt.Errorf("组件代码必须是 128 KB 以内的文本")
			}
		}
	}
	if raw, exists := v["inputs"]; exists {
		items, ok := raw.([]any)
		if !ok || len(items) > 32 {
			return fmt.Errorf("每个视图最多绑定 32 个指标")
		}
		for _, item := range items {
			row, _ := item.(map[string]any)
			if cfgStr(row, "metric") == "" {
				return fmt.Errorf("请选择指标")
			}
		}
	}
	return nil
}

// The dashboard and both agent entry points save the same widget schema.
func (a *App) createProjectWidget(_ http.ResponseWriter, r *http.Request) (any, error) {
	var args map[string]any
	if err := decode(r, &args); err != nil {
		return nil, err
	}
	if args == nil || aStr(args, "id") != "" {
		return nil, badRequest("请使用 PATCH 更新已有组件")
	}
	pid := r.PathValue("id")
	if pid == "global" {
		return nil, badRequest("请指定项目")
	}
	args["project_id"] = pid
	for _, tool := range hostTools {
		if tool.Name == "ph_upsert_widget" {
			if err := validateExternal(tool.Parameters, args, "widget"); err != nil {
				return nil, err
			}
			break
		}
	}
	w, err := a.saveWidget(args)
	if err != nil {
		return nil, badRequest(err.Error())
	}
	return ResolvedWidget{Widget: &w, Data: a.ResolveWidget(&w)}, nil
}

func (a *App) saveWidget(args map[string]any) (Widget, error) {
	st := a.Store
	var w Widget
	err := st.Write(func(s *State) error {
		pid := aStr(args, "project_id")
		if pid == "overview" || pid == "global" {
			pid = ""
		}
		if pid != "" {
			project := findProject(s, pid)
			if project == nil {
				return fmt.Errorf("项目 %s 不存在", pid)
			}
			pid = project.ID
		}
		var x *Widget
		if id := aStr(args, "id"); id != "" {
			x = findWidget(s, id)
			if x == nil {
				return fmt.Errorf("组件 %s 不存在", id)
			}
			if x.ProjectID != pid {
				return fmt.Errorf("组件不属于指定看板，请重新核对 project_id 和 id")
			}
		}
		if display, ok := aMap(args, "config")["view"]; ok {
			if err := validateWidgetView(display); err != nil {
				return err
			}
		}
		if aStr(args, "type") == "ranking" || (aStr(args, "type") == "" && x != nil && x.Type == "ranking") {
			cfg := aMap(args, "config")
			if !aHas(args, "config") && x != nil {
				cfg = x.Config
			}
			if err := validateRanking(cfg); err != nil {
				return err
			}
		}
		if x == nil {
			n := 0
			for _, w := range s.Widgets {
				if w.ProjectID == pid {
					n++
				}
			}
			x = &Widget{ID: NewID("wdg"), ProjectID: pid, Size: "md", Order: n, Config: map[string]any{}}
			s.Widgets = append(s.Widgets, x)
		}
		x.ProjectID = pid
		if v := aStr(args, "title"); v != "" {
			x.Title = v
		}
		if v := aStr(args, "type"); v != "" {
			x.Type = v
		}
		if v := aStr(args, "size"); v != "" {
			x.Size = v
		}
		if aHas(args, "pinned") {
			x.Pinned = aBool(args, "pinned", false)
		}
		if aHas(args, "order") {
			x.Order = int(aNum(args, "order", 0))
		}
		if aHas(args, "config") {
			cfg := aMap(args, "config")
			if x.Config["view"] != nil && !aHas(cfg, "view") {
				cfg = maps.Clone(cfg)
				cfg["view"] = x.Config["view"]
			}
			if x.Type == "resources" && x.Config["topology"] != nil && cfg["topology"] == nil {
				cfg["topology"] = x.Config["topology"]
			}
			if x.Type == "chart" && cfgStr(cfg, "placement") == "traffic" {
				for _, old := range s.Widgets {
					if old.ProjectID == pid && old.Type == "chart" && old.ID != x.ID && cfgStr(old.Config, "placement") == "traffic" {
						old.Config = maps.Clone(old.Config)
						delete(old.Config, "placement")
						old.touch()
					}
				}
			}
			if x.Type == "chart" && cfgBool(cfg, "featured", false) {
				for _, old := range s.Widgets {
					if old.ProjectID == pid && old.Type == "chart" && old.ID != x.ID && cfgBool(old.Config, "featured", false) {
						old.Config = maps.Clone(old.Config)
						delete(old.Config, "featured")
						old.touch()
					}
				}
			}
			x.Config = cfg
		}
		x.touch()
		w = *x
		return nil
	})
	if err != nil {
		return Widget{}, err
	}
	st.Changed("widgets", w.ProjectID)
	return w, nil
}

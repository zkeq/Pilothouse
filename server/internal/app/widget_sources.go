package app

import (
	"net/http"
	"regexp"
	"strings"
	"time"
)

// Preview resolves a copy from recorded data only. JSX never runs on the host.
func (a *App) previewView(_ http.ResponseWriter, r *http.Request) (any, error) {
	var req struct {
		ID    string         `json:"id"`
		Range string         `json:"range"`
		View  map[string]any `json:"view"`
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	if err := validateWidgetView(req.View); err != nil {
		return nil, badRequest(err.Error())
	}
	w := Widget{Type: "chart", Config: map[string]any{"series": req.View["inputs"]}}
	if req.ID != "" {
		a.Store.Read(func(s *State) {
			if item := findWidget(s, req.ID); item != nil {
				w = *item
				cfg := map[string]any{}
				for k, v := range item.Config {
					cfg[k] = v
				}
				cfg["view"] = req.View
				w.Config = cfg
			}
		})
		if w.ID == "" {
			return nil, notFound("组件不存在")
		}
	}
	return a.resolveWidget(&w, req.Range, time.Now()), nil
}

var sourcePrefix = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9._-]{0,62}\.$`)

// The owner's collector form is separate from the read-only widget sandbox.
// Agent callers continue to use ph_upsert_collector with its own approval checks.
func (a *App) saveCommandSource(_ http.ResponseWriter, r *http.Request) (any, error) {
	var req struct {
		ID, Name, Prefix, Command string
		Interval                  int
		Confirmed                 bool
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	if !req.Confirmed || strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Command) == "" || len(req.Command) > 65536 || req.Interval < 60 || req.Interval > 86400 || !sourcePrefix.MatchString(req.Prefix) {
		return nil, badRequest("请检查脚本、名称、指标前缀和周期，并确认在主机上执行")
	}
	pid := r.PathValue("id")
	var src Collector
	err := a.Store.Write(func(s *State) error {
		if findProject(s, pid) == nil {
			return notFound("项目不存在")
		}
		for _, c := range s.Collectors {
			if c.ID != req.ID && c.ProjectID == pid && c.MetricPrefix == req.Prefix {
				return badRequest("项目中已使用此前缀")
			}
		}
		cur := findCollector(s, req.ID)
		if req.ID != "" && (cur == nil || cur.ProjectID != pid || cur.Type != "command" || cur.Config["editor"] != "source") {
			return badRequest("只能编辑本项目通过自定义数据源创建的脚本")
		}
		if cur == nil {
			cur = &Collector{ID: NewID("col"), ProjectID: pid, Type: "command", CreatedAt: time.Now(), FailAfter: probeAttempts, LastStatus: StatusUnknown}
			s.Collectors = append(s.Collectors, cur)
		}
		cur.Config = map[string]string{"command": req.Command, "editor": "source"}
		cur.Name, cur.Interval, cur.MetricPrefix = strings.TrimSpace(req.Name), req.Interval, req.Prefix
		cur.Enabled = true
		src = *cur
		return nil
	})
	if err != nil {
		return nil, err
	}
	a.Store.Changed("collectors", pid)
	result, err := a.Scheduler.runSnapshot(r.Context(), src)
	if err != nil {
		return nil, err
	}
	return map[string]any{"id": src.ID, "status": result.Status, "values": result.Values}, nil
}

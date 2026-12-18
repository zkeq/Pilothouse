package app

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"maps"
	"net/http"
	"os/exec"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type apiError struct {
	code int
	msg  string
}

func (e apiError) Error() string { return e.msg }

func badRequest(msg string) error { return apiError{400, msg} }
func notFound(msg string) error   { return apiError{404, msg} }

type handlerFunc func(w http.ResponseWriter, r *http.Request) (any, error)

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func decode(r *http.Request, v any) error {
	body, err := io.ReadAll(io.LimitReader(r.Body, 8*1024*1024))
	if err != nil {
		return badRequest(err.Error())
	}
	if len(body) == 0 {
		return nil
	}
	if err := json.Unmarshal(body, v); err != nil {
		return badRequest("JSON 格式错误: " + err.Error())
	}
	return nil
}

// Handler builds the HTTP handler: JSON API under /api and the embedded web UI.
func (a *App) Handler() http.Handler {
	mux := http.NewServeMux()
	route := func(pattern string, h handlerFunc, auth bool) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if auth && !a.authorized(r) {
				writeJSON(w, 401, map[string]string{"error": "未授权：连接密钥错误"})
				return
			}
			if auth {
				a.rememberOrigin(r)
			}
			v, err := h(w, r)
			if err != nil {
				var ae apiError
				if errors.As(err, &ae) {
					writeJSON(w, ae.code, map[string]string{"error": ae.msg})
				} else {
					writeJSON(w, 500, map[string]string{"error": err.Error()})
				}
				return
			}
			if v == nil {
				return // handler wrote the response itself
			}
			writeJSON(w, 200, v)
		})
	}
	api := func(pattern string, h handlerFunc) { route(pattern, h, true) }
	a.registerExternalAgent(route)
	route("POST /api/login/exchange", a.exchangeLogin, false)

	route("GET /api/ping", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var name string
		a.Store.Read(func(st *State) { name = st.Settings.InstanceName })
		return map[string]any{"app": "pilothouse", "version": a.Version, "name": name, "time": time.Now()}, nil
	}, false)
	api("GET /api/stream", a.handleStream("global"))
	api("GET /api/overview", a.handleOverview)
	api("GET /api/activity", func(w http.ResponseWriter, r *http.Request) (any, error) {
		pid := r.URL.Query().Get("project")
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit <= 0 {
			limit = 50
		}
		out := []Activity{}
		a.Store.Read(func(st *State) {
			for i := len(st.Activity) - 1; i >= 0 && len(out) < limit; i-- {
				if pid == "" || st.Activity[i].ProjectID == pid {
					out = append(out, *st.Activity[i])
				}
			}
		})
		return out, nil
	})

	// projects
	api("GET /api/projects", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var out []ProjectSummary
		a.Store.Read(func(st *State) {
			for _, p := range st.Projects {
				out = append(out, summarize(st, p))
			}
		})
		if out == nil {
			out = []ProjectSummary{}
		}
		return out, nil
	})
	api("POST /api/projects", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			Name        string   `json:"name"`
			Description string   `json:"description"`
			Tags        []string `json:"tags"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if strings.TrimSpace(in.Name) == "" {
			return nil, badRequest("项目名不能为空")
		}
		p := &Project{ID: NewID("prj"), Name: strings.TrimSpace(in.Name), Description: in.Description, Tags: nonNil(in.Tags), IngestToken: NewSecret("ing_"), CreatedAt: time.Now(), UpdatedAt: time.Now()}
		_ = a.Store.Write(func(st *State) error {
			p.Order = len(st.Projects)
			st.Projects = append(st.Projects, p)
			return nil
		})
		a.Store.Changed("projects", p.ID)
		return p, nil
	})
	api("GET /api/projects/{id}", a.handleProject)
	api("POST /api/projects/{id}/live", a.liveProject)
	api("GET /api/projects/{id}/topology", a.handleTopology)
	api("PUT /api/projects/{id}/topology", a.handleTopology)
	api("PATCH /api/projects/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in map[string]any
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		var out Project
		err := a.Store.Write(func(st *State) error {
			p := findProject(st, r.PathValue("id"))
			if p == nil {
				return notFound("项目不存在")
			}
			if v, ok := in["name"].(string); ok && strings.TrimSpace(v) != "" {
				p.Name = strings.TrimSpace(v)
			}
			if v, ok := in["description"].(string); ok {
				p.Description = v
			}
			if v, ok := in["memory"].(string); ok {
				p.Memory = v
			}
			if v, ok := in["color"].(string); ok {
				p.Color = v
			}
			if _, ok := in["tags"]; ok {
				p.Tags = aStrList(in, "tags")
			}
			if v, ok := in["order"].(float64); ok {
				p.Order = int(v)
			}
			if b, ok := in["rotateIngestToken"].(bool); ok && b {
				p.IngestToken = NewSecret("ing_")
			}
			p.UpdatedAt = time.Now()
			out = *p
			return nil
		})
		if err != nil {
			return nil, err
		}
		a.Store.Changed("projects", out.ID)
		return out, nil
	})
	api("POST /api/projects/reorder", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			IDs []string `json:"ids"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		_ = a.Store.Write(func(st *State) error {
			for i, id := range in.IDs {
				if p := findProject(st, id); p != nil {
					p.Order = i
				}
			}
			return nil
		})
		a.Store.Changed("projects", "")
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/projects/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("project", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})
	api("GET /api/boards/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		id := r.PathValue("id")
		if id == "overview" {
			id = ""
		}
		return a.boardForRange(id, r.URL.Query().Get("range")), nil
	})
	api("GET /api/metrics", func(w http.ResponseWriter, r *http.Request) (any, error) {
		q := r.URL.Query()
		points, _ := strconv.Atoi(q.Get("points"))
		if points <= 0 {
			points = 200
		}
		if q.Get("metric") == "" {
			return a.Store.Metrics.Names(q.Get("project")), nil
		}
		if q.Get("display") == "daily" {
			now := time.Now()
			midnight := beijingDay(now.Unix())*86400 - 8*3600
			since := time.Unix(midnight, 0)
			// With no explicit range, keep the original today-only API.
			if duration := metricRanges[q.Get("range")]; duration > 0 {
				since = now.Add(-duration)
			}
			raw := a.Store.Metrics.Query(q.Get("project"), q.Get("metric"), since, 0)
			display := a.usageDisplay()
			out := map[string]any{"mode": display.mode, "from": since.Unix(), "to": now.Unix(), "points": display.points(raw, "daily", 400)}
			if display.mode == "interval" {
				out["usageBucketMinutes"] = display.minutes
			}
			if latest, ok := a.currentPoint(q.Get("project"), q.Get("metric"), since, raw); ok && latest.T >= midnight {
				out["total"] = latest.V
			}
			return out, nil
		}
		return nonNilPts(a.Store.Metrics.Query(q.Get("project"), q.Get("metric"), time.Now().Add(-rangeDur(q.Get("range"))), points)), nil
	})

	// resources
	api("POST /api/projects/{id}/resources/{resource}/monitor", a.monitorContainer)
	api("GET /api/projects/{id}/resources/{resource}/cdn-usage", a.handleCDNUsage)
	api("GET /api/projects/{id}/resources/{resource}/usage", a.handleResourceUsage)
	api("PATCH /api/resources/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			Endpoint *string         `json:"endpoint"`
			ServerID *string         `json:"serverId"`
			Detail   *ResourceDetail `json:"detail"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if in.Endpoint == nil && in.ServerID == nil && in.Detail == nil {
			return nil, badRequest("请指定资源地址、所属服务器或详情配置")
		}
		if err := in.Detail.validate(); err != nil {
			return nil, err
		}
		var projects []string
		err := a.Store.Write(func(st *State) error {
			res := findResource(st, r.PathValue("id"))
			if res == nil {
				return notFound("资源不存在")
			}
			if in.ServerID != nil {
				sid := strings.TrimSpace(*in.ServerID)
				if sid != "" {
					sv := findServer(st, sid)
					if sv == nil {
						return badRequest("服务器不存在")
					}
					sid = sv.ID
				}
				res.ServerID = sid
			}
			if in.Endpoint != nil {
				res.Endpoint = strings.TrimSpace(*in.Endpoint)
			}
			if in.Detail != nil {
				res.Detail = in.Detail
			}
			projects = append(projects, res.ProjectIDs...)
			return nil
		})
		if err != nil {
			return nil, err
		}
		for _, pid := range projects {
			a.Store.Changed("resources", pid)
		}
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/resources/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("resource", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})

	// servers
	api("GET /api/servers/{id}", a.serverDashboard)
	api("POST /api/servers/{id}/live", a.liveServer)
	api("GET /api/servers", func(w http.ResponseWriter, r *http.Request) (any, error) {
		out := []map[string]any{}
		a.Store.Read(func(st *State) {
			for _, sv := range st.Servers {
				out = append(out, publicServer(st, sv))
			}
		})
		return out, nil
	})
	api("POST /api/servers", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in Server
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		return a.addServer(r.Context(), in)
	})
	api("PATCH /api/servers/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in map[string]any
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		id := r.PathValue("id")
		err := a.Store.Write(func(st *State) error {
			sv := findServer(st, id)
			if sv == nil {
				return notFound("服务器不存在")
			}
			if v := aStr(in, "name"); v != "" {
				sv.Name = v
			}
			if sv.AuthType != "local" {
				if v := aStr(in, "host"); v != "" {
					sv.Host = v
				}
				if v := aStr(in, "user"); v != "" {
					sv.User = v
				}
				if v := aNum(in, "port", 0); v > 0 {
					sv.Port = int(v)
				}
				if v := aStr(in, "password"); v != "" {
					sv.Password = v
				}
				if v := aStr(in, "privateKey"); v != "" {
					sv.PrivateKey = v
					sv.AuthType = "key"
				}
			}
			if aHas(in, "tags") {
				sv.Tags = aStrList(in, "tags")
			}
			if aBool(in, "resetHostKey", false) && sv.Facts != nil {
				delete(sv.Facts, "hostKey")
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		a.SSH.Drop(id)
		a.Store.Changed("servers", "")
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/servers/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("server", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})
	api("POST /api/servers/{id}/discover", func(w http.ResponseWriter, r *http.Request) (any, error) {
		sv, ok := a.serverCopy(r.PathValue("id"))
		if !ok {
			return nil, notFound("服务器不存在")
		}
		out, err := a.discoverServer(r.Context(), sv)
		if err != nil {
			_ = a.Store.Write(func(st *State) error {
				if x := findServer(st, sv.ID); x != nil {
					x.Status = StatusDown
					x.LastError = err.Error()
				}
				return nil
			})
			a.Store.Changed("servers", "")
			return nil, badRequest(err.Error())
		}
		var v any
		_ = json.Unmarshal([]byte(out), &v)
		return v, nil
	})
	api("POST /api/servers/{id}/monitor", func(w http.ResponseWriter, r *http.Request) (any, error) {
		// one-click: attach a server health collector to a project
		var in struct {
			ProjectID string `json:"projectId"`
			Interval  int    `json:"interval"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		return a.monitorResource(r.Context(), in.ProjectID, "", r.PathValue("id"), in.Interval)
	})

	// collectors
	api("POST /api/projects/{id}/sources", a.saveCommandSource)
	api("POST /api/widgets/preview", a.previewView)
	api("GET /api/collectors/{id}/history", a.monitorHistory)
	api("PATCH /api/collectors/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in map[string]any
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		var pid string
		err := a.Store.Write(func(st *State) error {
			c := findCollector(st, r.PathValue("id"))
			if c == nil {
				return notFound("采集器不存在")
			}
			if aHas(in, "resourceId") {
				rid, ok := in["resourceId"].(string)
				res := findResource(st, rid)
				if !ok || (rid != "" && (res == nil || !contains(res.ProjectIDs, c.ProjectID))) {
					return badRequest("关联资源不属于当前项目")
				}
				c.ResourceID = rid
			}
			if aHas(in, "enabled") {
				c.Enabled = aBool(in, "enabled", true)
			}
			if v := aNum(in, "interval", 0); v > 0 {
				c.Interval = int(v)
			}
			if v := aStr(in, "name"); v != "" {
				c.Name = v
			}
			pid = c.ProjectID
			return nil
		})
		if err != nil {
			return nil, err
		}
		a.Store.Changed("collectors", pid)
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/collectors/{id}/run", func(w http.ResponseWriter, r *http.Request) (any, error) {
		return a.Scheduler.RunNow(r.Context(), r.PathValue("id"))
	})
	api("DELETE /api/collectors/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("collector", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})

	// widgets
	api("POST /api/projects/{id}/widgets", a.createProjectWidget)
	api("PATCH /api/widgets/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in map[string]any
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		var pid string
		err := a.Store.Write(func(st *State) error {
			x := findWidget(st, r.PathValue("id"))
			if x == nil {
				return notFound("组件不存在")
			}
			if stamp := aStr(in, "expectedUpdatedAt"); stamp != "" && stamp != x.UpdatedAt.Format(time.RFC3339Nano) {
				return badRequest("组件已被其他人更新，请重新打开后再编辑")
			}
			if x.Type == "ranking" && aHas(in, "config") {
				if err := validateRanking(aMap(in, "config")); err != nil {
					return badRequest(err.Error())
				}
			}
			// Patch the view independently so an open editor cannot overwrite new sources.
			if display, ok := in["view"]; ok {
				if aHas(in, "config") {
					return badRequest("请单独更新组件视图")
				}
				if err := validateWidgetView(display); err != nil {
					return badRequest(err.Error())
				}
				cfg := maps.Clone(x.Config)
				if cfg == nil {
					cfg = map[string]any{}
				}
				cfg["view"] = display
				x.Config = cfg
			}
			if aHas(in, "config") {
				cfg := aMap(in, "config")
				if display, ok := cfg["view"]; ok {
					if err := validateWidgetView(display); err != nil {
						return badRequest(err.Error())
					}
				} else if x.Config["view"] != nil {
					cfg["view"] = x.Config["view"]
				}
				x.Config = cfg
			}
			if v := aStr(in, "title"); v != "" {
				x.Title = v
			}
			if v := aStr(in, "size"); v != "" {
				x.Size = v
			}
			if aHas(in, "pinned") {
				x.Pinned = aBool(in, "pinned", false)
			}
			x.UpdatedAt = time.Now()
			pid = x.ProjectID
			return nil
		})
		if err != nil {
			return nil, err
		}
		a.Store.Changed("widgets", pid)
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/widgets/reorder", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			IDs []string `json:"ids"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		var pid string
		_ = a.Store.Write(func(st *State) error {
			for i, id := range in.IDs {
				if x := findWidget(st, id); x != nil {
					x.Order = i
					pid = x.ProjectID
				}
			}
			return nil
		})
		a.Store.Changed("widgets", pid)
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/widgets/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("widget", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})

	// alerts, rules, actions, tasks
	api("GET /api/alerts", func(w http.ResponseWriter, r *http.Request) (any, error) {
		status := r.URL.Query().Get("status")
		pid := r.URL.Query().Get("project")
		out := []Alert{}
		a.Store.Read(func(st *State) {
			for i := len(st.Alerts) - 1; i >= 0 && len(out) < 300; i-- {
				al := st.Alerts[i]
				if (status == "" || al.Status == status || (status == "open" && al.Status != "resolved")) && (pid == "" || al.ProjectID == pid) {
					out = append(out, *al)
				}
			}
		})
		return out, nil
	})
	api("POST /api/alerts/{id}/{op}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		op := r.PathValue("op")
		var src string
		err := a.Store.Write(func(st *State) error {
			for _, al := range st.Alerts {
				if al.ID == r.PathValue("id") {
					src = al.Source
					if op == "ack" {
						al.Status = "acked"
						al.UpdatedAt = time.Now()
					}
					return nil
				}
			}
			return notFound("告警不存在")
		})
		if err != nil {
			return nil, err
		}
		if op == "resolve" {
			a.Alerts.Resolve(src)
		}
		a.Store.Changed("alerts", "")
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/rules/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("rule", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})
	api("POST /api/actions/{id}/run", func(w http.ResponseWriter, r *http.Request) (any, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
		defer cancel()
		out, err := a.RunAction(ctx, r.PathValue("id"), "user")
		if err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]string{"output": out}, nil
	})
	api("DELETE /api/actions/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_, err := a.DeleteEntity("action", r.PathValue("id"))
		return map[string]bool{"ok": err == nil}, err
	})
	api("GET /api/tasks", func(w http.ResponseWriter, r *http.Request) (any, error) {
		pid := r.URL.Query().Get("project")
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit <= 0 {
			limit = 100
		}
		out := []Task{}
		a.Store.Read(func(st *State) {
			for _, t := range st.Tasks {
				if pid == "" || t.ProjectID == pid {
					out = append(out, *t)
				}
			}
		})
		sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
		if len(out) > limit {
			out = out[:limit]
		}
		return out, nil
	})

	// channels
	api("GET /api/channels", func(w http.ResponseWriter, r *http.Request) (any, error) {
		out := []Channel{}
		a.Store.Read(func(st *State) {
			for _, c := range st.Channels {
				cc := *c
				cc.Config = maskConfig(c.Config)
				out = append(out, cc)
			}
		})
		return out, nil
	})
	api("POST /api/channels", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in Channel
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if in.Type == "" {
			return nil, badRequest("请选择渠道类型")
		}
		in.ID = NewID("chn")
		in.Enabled = true
		in.Name = orDefault(in.Name, in.Type)
		in.MinSeverity = orDefault(in.MinSeverity, "warning")
		if in.Config == nil {
			in.Config = map[string]string{}
		}
		c := in
		_ = a.Store.Write(func(st *State) error { st.Channels = append(st.Channels, &c); return nil })
		a.Store.Changed("channels", "")
		return map[string]string{"id": c.ID}, nil
	})
	api("PATCH /api/channels/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in Channel
		var raw map[string]any
		body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		_ = json.Unmarshal(body, &in)
		_ = json.Unmarshal(body, &raw)
		err := a.Store.Write(func(st *State) error {
			for _, c := range st.Channels {
				if c.ID == r.PathValue("id") {
					if in.Name != "" {
						c.Name = in.Name
					}
					if in.MinSeverity != "" {
						c.MinSeverity = in.MinSeverity
					}
					if _, ok := raw["enabled"]; ok {
						c.Enabled = in.Enabled
					}
					if c.Config == nil {
						c.Config = map[string]string{}
					}
					for k, v := range in.Config {
						if strings.HasPrefix(v, "••••") {
							continue
						}
						c.Config[k] = v
					}
					return nil
				}
			}
			return notFound("渠道不存在")
		})
		if err != nil {
			return nil, err
		}
		a.Store.Changed("channels", "")
		return map[string]bool{"ok": true}, nil
	})
	api("DELETE /api/channels/{id}", func(w http.ResponseWriter, r *http.Request) (any, error) {
		_ = a.Store.Write(func(st *State) error {
			out := st.Channels[:0]
			for _, c := range st.Channels {
				if c.ID != r.PathValue("id") {
					out = append(out, c)
				}
			}
			st.Channels = out
			return nil
		})
		a.Store.Changed("channels", "")
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/channels/{id}/test", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var c *Channel
		a.Store.Read(func(st *State) {
			for _, x := range st.Channels {
				if x.ID == r.PathValue("id") {
					cc := *x
					cc.Config = copyMap(x.Config)
					c = &cc
				}
			}
		})
		if c == nil {
			return nil, notFound("渠道不存在")
		}
		if err := a.Alerts.Send(*c, "Pilothouse 测试通知", "如果你看到这条消息，说明通知渠道配置正确。"); err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]bool{"ok": true}, nil
	})

	// settings
	api("GET /api/update", a.update)
	api("POST /api/update", a.update)
	api("GET /api/settings", func(w http.ResponseWriter, r *http.Request) (any, error) {
		return a.publicSettings(), nil
	})
	api("PATCH /api/settings", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in map[string]any
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		minutes := aNum(in, "usageBucketMinutes", 0)
		if aHas(in, "usageBucketMinutes") && !validUsageBucketMinutes(minutes) {
			return nil, badRequest("分时合并周期请选择 5 分钟、15 分钟、30 分钟或 1 小时")
		}
		if mode := aStr(in, "usageCurve"); aHas(in, "usageCurve") && mode != "interval" && mode != "cumulative" {
			return nil, badRequest("请选择分时或累计曲线")
		}
		if aHas(in, "approvalMode") && !validApproval(aStr(in, "approvalMode")) {
			return nil, badRequest("不支持的命令审批模式")
		}
		if aHas(in, "modelProtocol") && !validModelProtocol(aStr(in, "modelProtocol")) {
			return nil, badRequest("不支持的模型协议")
		}
		restart, approvalChanged := false, false
		_ = a.Store.Write(func(st *State) error {
			s := &st.Settings
			if aHas(in, "modelBaseUrl") {
				in["modelBaseUrl"] = cleanModelBase(aStr(in, "modelBaseUrl"))
				if !sameModelEndpoint(s.ModelBaseURL, aStr(in, "modelBaseUrl")) {
					s.ModelAPIKey = ""
					s.Models = nil
				}
			}
			for k, ptr := range map[string]*string{"engine": &s.Engine, "modelProtocol": &s.ModelProtocol, "modelBaseUrl": &s.ModelBaseURL, "model": &s.Model, "thinkingLevel": &s.ThinkingLevel, "ompPath": &s.OmpPath, "instanceName": &s.InstanceName, "publicUrl": &s.PublicURL, "approvalMode": &s.ApprovalMode} {
				if aHas(in, k) {
					if *ptr != aStr(in, k) {
						approvalChanged = approvalChanged || k == "approvalMode"
						restart = restart || k != "instanceName" && k != "publicUrl"
					}
					*ptr = aStr(in, k)
				}
			}
			if v := aStr(in, "modelApiKey"); v != "" {
				s.ModelAPIKey = v
				restart = true
			}
			if aHas(in, "models") {
				s.Models = aStrList(in, "models")
			}
			if s.ModelProtocol == "gemini" && aHas(in, "model") {
				s.Model = strings.TrimPrefix(s.Model, "models/")
			}
			if aHas(in, "usageBucketMinutes") {
				s.UsageBucketMinutes = int(minutes)
			}
			if mode := aStr(in, "usageCurve"); mode != "" {
				s.UsageCurve = mode
			}
			if v := aNum(in, "defaultInterval", 0); v >= 15 {
				s.DefaultInterval = int(v)
			}
			return nil
		})
		if restart {
			a.Agents.RestartAll(approvalChanged)
		}
		a.Store.Changed("settings", "")
		return a.publicSettings(), nil
	})
	api("POST /api/settings/models/discover", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			Protocol string `json:"modelProtocol"`
			BaseURL  string `json:"baseUrl"`
			APIKey   string `json:"apiKey"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		a.Store.Read(func(st *State) {
			if in.Protocol == "" {
				in.Protocol = st.Settings.ModelProtocol
			}
			if in.APIKey == "" && sameModelEndpoint(in.BaseURL, st.Settings.ModelBaseURL) {
				in.APIKey = st.Settings.ModelAPIKey
			}
		})
		ids, base, err := DiscoverModels(r.Context(), in.Protocol, in.BaseURL, in.APIKey)
		if err != nil {
			return nil, badRequest("获取模型失败：" + err.Error())
		}
		sort.Strings(ids)
		return map[string]any{"models": ids, "baseUrl": base}, nil
	})
	api("POST /api/settings/rotate-token", func(w http.ResponseWriter, r *http.Request) (any, error) {
		return map[string]string{"token": a.Store.ResetToken()}, nil
	})

	// agent
	api("GET /api/agent/status", func(w http.ResponseWriter, r *http.Request) (any, error) {
		bin := a.Agents.FindOmp()
		ver, probeErr := "", ""
		if bin != "" {
			ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
			cmd := exec.CommandContext(ctx, bin, "--version")
			cmd.Env = agentEnv()
			out, err := cmd.CombinedOutput()
			cancel()
			if err != nil {
				probeErr = fmt.Sprintf("oh-my-pi 启动失败：%v %s", err, truncate(strings.TrimSpace(string(out)), 300))
			} else {
				ver = strings.TrimSpace(truncate(string(out), 120))
			}
		}
		installer.Lock()
		defer installer.Unlock()
		return map[string]any{"engine": a.Agents.resolveEngine(), "ompPath": bin, "ompVersion": ver, "probeError": probeErr, "installing": installer.running, "log": installer.log.String(), "exitErr": installer.err}, nil
	})
	api("POST /api/agent/install", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			Mirror bool `json:"mirror"`
		}
		_ = decode(r, &in)
		if err := StartInstallOmp(in.Mirror); err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]bool{"ok": true}, nil
	})
	api("GET /api/agent/sessions", a.listSessions)
	api("POST /api/agent/sessions", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			ProjectID string `json:"projectId"`
			Title     string `json:"title"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		s, err := a.Agents.CreateSession(in.ProjectID, in.Title)
		if err != nil {
			return nil, badRequest(err.Error())
		}
		return s, nil
	})
	api("GET /api/agent/sessions/{id}", a.sessionPage)
	api("PATCH /api/agent/sessions/{id}", a.editSession)
	api("DELETE /api/agent/sessions/{id}", a.editSession)
	api("GET /api/agent/sessions/{id}/stream", func(w http.ResponseWriter, r *http.Request) (any, error) {
		return a.handleStream("session:"+r.PathValue("id"))(w, r)
	})
	api("POST /api/agent/sessions/{id}/prompt", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			Text string `json:"text"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if strings.TrimSpace(in.Text) == "" {
			return nil, badRequest("消息为空")
		}
		if err := a.Agents.Prompt(r.PathValue("id"), in.Text); err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/agent/sessions/{id}/abort", func(w http.ResponseWriter, r *http.Request) (any, error) {
		a.Agents.Abort(r.PathValue("id"))
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/agent/sessions/{id}/answer", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			RequestID string         `json:"requestId"`
			Answer    map[string]any `json:"answer"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if err := a.Agents.Answer(r.PathValue("id"), in.RequestID, in.Answer); err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/agent/sessions/{id}/form", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			RequestID string            `json:"requestId"`
			Values    map[string]string `json:"values"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		if err := a.Agents.SubmitForm(r.PathValue("id"), in.RequestID, in.Values); err != nil {
			return nil, badRequest(err.Error())
		}
		return map[string]bool{"ok": true}, nil
	})
	api("POST /api/agent/sessions/{id}/relay", func(w http.ResponseWriter, r *http.Request) (any, error) {
		var in struct {
			URL string `json:"url"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		out, err := RelayCallback(in.URL)
		if err != nil {
			return nil, badRequest(err.Error())
		}
		if ls, gerr := a.Agents.get(r.PathValue("id")); gerr == nil {
			a.Agents.notice(ls, "info", "已在服务器本机转发授权回调："+out)
			if a.Agents.IsBusy(ls.id) && ls.omp != nil {
				_ = ls.omp.send(map[string]any{"type": "steer", "message": "（系统）用户已完成浏览器授权，回调已在本机转发：" + out + "。请检查 CLI 登录状态并继续。"})
			}
		}
		return map[string]string{"result": out}, nil
	})

	// ingest (project token or admin token)
	route("POST /api/ingest/{project}/tasks", func(w http.ResponseWriter, r *http.Request) (any, error) {
		pid, err := a.ingestAuth(r)
		if err != nil {
			return nil, err
		}
		body, _ := io.ReadAll(io.LimitReader(r.Body, 4<<20))
		var list []Task
		trimmed := strings.TrimSpace(string(body))
		if strings.HasPrefix(trimmed, "[") {
			if err := json.Unmarshal(body, &list); err != nil {
				return nil, badRequest(err.Error())
			}
		} else {
			var wrapper struct {
				Tasks []Task `json:"tasks"`
			}
			if json.Unmarshal(body, &wrapper) == nil && len(wrapper.Tasks) > 0 {
				list = wrapper.Tasks
			} else {
				var t Task
				if err := json.Unmarshal(body, &t); err != nil {
					return nil, badRequest(err.Error())
				}
				list = []Task{t}
			}
		}
		out := []Task{}
		for _, t := range list {
			res, err := a.UpsertTask(pid, t)
			if err != nil {
				return nil, badRequest(err.Error())
			}
			out = append(out, res)
		}
		return map[string]any{"ok": true, "tasks": out}, nil
	}, false)
	route("POST /api/ingest/{project}/metrics", func(w http.ResponseWriter, r *http.Request) (any, error) {
		pid, err := a.ingestAuth(r)
		if err != nil {
			return nil, err
		}
		var in struct {
			Metrics map[string]float64 `json:"metrics"`
			TS      int64              `json:"ts"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		at := time.Now()
		if in.TS > 0 {
			at = time.Unix(in.TS, 0)
		}
		for k, v := range in.Metrics {
			a.Store.Metrics.Add(pid, k, at, v)
		}
		a.Alerts.EvaluateRules(pid, in.Metrics)
		a.Hub().Publish("global", Event{Type: "metrics", Data: map[string]any{"projectId": pid}})
		return map[string]any{"ok": true, "count": len(in.Metrics)}, nil
	}, false)

	mux.Handle("/", a.webUI())
	return withCORS(mux)
}

func slug(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if b.Len() > 0 && !strings.HasSuffix(b.String(), "_") {
			b.WriteRune('_')
		}
	}
	out := strings.Trim(b.String(), "_")
	if out == "" {
		out = "host"
	}
	return out
}

func maskConfig(c map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range c {
		lk := strings.ToLower(k)
		if (strings.Contains(lk, "token") || strings.Contains(lk, "key") || strings.Contains(lk, "secret") || strings.Contains(lk, "webhook") || strings.Contains(lk, "authorization")) && len(v) > 4 {
			out[k] = "••••" + v[len(v)-4:]
		} else {
			out[k] = v
		}
	}
	return out
}

func publicServer(st *State, sv *Server) map[string]any {
	var projects []string
	for _, r := range st.Resources {
		if r.ServerID == sv.ID {
			for _, p := range r.ProjectIDs {
				if !contains(projects, p) {
					projects = append(projects, p)
				}
			}
		}
	}
	var cols []CollectorBrief
	var monitor *Collector
	for _, c := range st.Collectors {
		if c.Config["serverId"] == sv.ID {
			if !c.Enabled {
				continue
			}
			if c.Type == "server" && (monitor == nil || monitor.LastRun == nil || (c.LastRun != nil && c.LastRun.After(*monitor.LastRun))) {
				monitor = c
			}
			cols = append(cols, CollectorBrief{ID: c.ID, Name: c.Name, ResourceID: c.ResourceID, Type: c.Type, Status: c.LastStatus, Message: c.LastMessage, LastRun: c.LastRun})
			if !contains(projects, c.ProjectID) {
				projects = append(projects, c.ProjectID)
			}
		}
	}
	var usage map[string]any
	if monitor != nil {
		usage = map[string]any{"id": monitor.ID, "projectId": monitor.ProjectID, "metricPrefix": monitor.MetricPrefix, "lastRun": monitor.LastRun, "lastValues": monitor.LastValues, "lastData": monitor.LastData, "interval": monitor.Interval}
	}
	return map[string]any{
		"monitor": usage,
		"id":      sv.ID, "name": sv.Name, "host": sv.Host, "port": sv.Port, "user": sv.User, "authType": sv.AuthType,
		"hasPassword": sv.Password != "", "hasKey": sv.PrivateKey != "", "tags": sv.Tags, "facts": sv.Facts,
		"status": sv.Status, "lastSeen": sv.LastSeen, "lastError": sv.LastError, "createdAt": sv.CreatedAt,
		"projectIds": nonNil(projects), "collectors": cols,
	}
}

func (a *App) publicSettings() map[string]any {
	var s Settings
	a.Store.Read(func(st *State) { s = st.Settings })
	display := s.usageDisplay()
	return map[string]any{
		"usageCurve": display.mode, "usageBucketMinutes": display.minutes,
		"engine": s.Engine, "modelProtocol": s.ModelProtocol, "modelBaseUrl": s.ModelBaseURL, "hasApiKey": s.ModelAPIKey != "", "model": s.Model, "models": nonNil(s.Models),
		"thinkingLevel": s.ThinkingLevel, "ompPath": s.OmpPath, "defaultInterval": s.DefaultInterval, "instanceName": s.InstanceName,
		"publicUrl": s.PublicURL, "approvalMode": approvalMode(s.ApprovalMode), "updateAPI": 1, "version": a.Version, "detectedUrl": a.PublicURL(),
	}
}

func (a *App) authorized(r *http.Request) bool {
	tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if tok == "" {
		tok = r.URL.Query().Get("token")
	}
	want := a.Store.Token()
	return tok != "" && (subtle.ConstantTimeCompare([]byte(tok), []byte(want)) == 1 ||
		(strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") && validBrowserSession(tok, want)))
}

func (a *App) rememberOrigin(r *http.Request) {
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	host := r.Header.Get("X-Forwarded-Host")
	if host == "" {
		host = r.Host
	}
	if host != "" && !strings.HasPrefix(host, "localhost") && !strings.HasPrefix(host, "127.0.0.1") {
		a.notePublicURL(scheme + "://" + host)
	}
}

func (a *App) ingestAuth(r *http.Request) (string, error) {
	pid := r.PathValue("project")
	tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if tok == "" {
		tok = r.URL.Query().Get("token")
	}
	var want string
	var realID string
	a.Store.Read(func(st *State) {
		if p := findProject(st, pid); p != nil {
			want, realID = p.IngestToken, p.ID
		}
	})
	if realID == "" {
		return "", notFound("项目不存在")
	}
	if tok != "" && (subtle.ConstantTimeCompare([]byte(tok), []byte(want)) == 1 || a.authorized(r)) {
		return realID, nil
	}
	return "", apiError{401, "ingest token 错误"}
}

func withCORS(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/login/exchange" {
			h.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Max-Age", "86400")
		if r.Method == http.MethodOptions {
			w.WriteHeader(204)
			return
		}
		h.ServeHTTP(w, r)
	})
}

func (a *App) handleStream(topic string) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) (any, error) {
		fl, ok := w.(http.Flusher)
		if !ok {
			return nil, errors.New("streaming unsupported")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache, no-transform")
		w.Header().Set("Connection", "keep-alive")
		w.Header().Set("X-Accel-Buffering", "no")
		w.WriteHeader(200)
		ch := a.Hub().Subscribe(topic)
		defer a.Hub().Unsubscribe(topic, ch)
		fmt.Fprintf(w, "event: hello\ndata: {}\n\n")
		fl.Flush()
		ping := time.NewTicker(20 * time.Second)
		defer ping.Stop()
		for {
			select {
			case <-r.Context().Done():
				return nil, nil
			case ev := <-ch:
				b, _ := json.Marshal(ev)
				fmt.Fprintf(w, "data: %s\n\n", b)
				fl.Flush()
			case <-ping.C:
				fmt.Fprintf(w, ": ping\n\n")
				fl.Flush()
			}
		}
	}
}

func (a *App) handleOverview(w http.ResponseWriter, r *http.Request) (any, error) {
	type row struct {
		ProjectSummary
		PinnedData []ResolvedWidget `json:"pinnedData"`
	}
	var rows []row
	kpi := map[string]any{}
	var activity []Activity
	var alerts []Alert
	var servers []map[string]any
	a.Store.Read(func(st *State) {
		counts := map[string]int{}
		tasks := map[string]int{}
		for _, p := range st.Projects {
			s := summarize(st, p)
			project := *s.Project
			// Only the project detail page needs the runbook and ingest credentials.
			project.IngestToken, project.Memory, project.MemorySources = "", "", nil
			s.Project = &project
			counts[s.Status]++
			for k, v := range s.Tasks24h {
				tasks[k] += v
			}
			rows = append(rows, row{ProjectSummary: s})
		}
		srv := map[string]int{}
		for _, sv := range st.Servers {
			srv[orDefault(sv.Status, StatusUnknown)]++
			servers = append(servers, map[string]any{"id": sv.ID, "name": sv.Name, "status": sv.Status, "host": sv.Host})
		}
		open := 0
		critical := 0
		for _, al := range st.Alerts {
			if al.Status == "firing" {
				open++
				if al.Severity == "critical" {
					critical++
				}
			}
		}
		for i := len(st.Alerts) - 1; i >= 0 && len(alerts) < 8; i-- {
			if st.Alerts[i].Status != "resolved" {
				alerts = append(alerts, *st.Alerts[i])
			}
		}
		collectors := map[string]int{}
		for _, c := range st.Collectors {
			if c.Enabled {
				collectors[orDefault(c.LastStatus, StatusUnknown)]++
				collectors["total"]++
			}
		}
		kpi = map[string]any{"projects": len(st.Projects), "projectStatus": counts, "servers": len(st.Servers), "serverStatus": srv,
			"openAlerts": open, "criticalAlerts": critical, "tasks24h": tasks, "collectors": collectors}
		for i := len(st.Activity) - 1; i >= 0 && len(activity) < 30; i-- {
			activity = append(activity, *st.Activity[i])
		}
	})
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Project.Order < rows[j].Project.Order })
	for i := range rows {
		for _, w := range rows[i].Pinned {
			c := *w
			rows[i].PinnedData = append(rows[i].PinnedData, ResolvedWidget{Widget: &c, Data: a.ResolveWidget(&c)})
		}
		if rows[i].PinnedData == nil {
			rows[i].PinnedData = []ResolvedWidget{}
		}
		// health strip: up/down of the project's collectors over 24h is costly; send last 24 hourly worst statuses via "up" metrics
	}
	if rows == nil {
		rows = []row{}
	}
	return map[string]any{"kpi": kpi, "projects": rows, "board": a.Board(""), "activity": nonNilAct(activity), "alerts": nonNilAlerts(alerts), "servers": servers}, nil
}

func nonNilAct(a []Activity) []Activity {
	if a == nil {
		return []Activity{}
	}
	return a
}

func nonNilAlerts(a []Alert) []Alert {
	if a == nil {
		return []Alert{}
	}
	return a
}

func (a *App) handleProject(w http.ResponseWriter, r *http.Request) (any, error) {
	id := r.PathValue("id")
	var out map[string]any
	a.Store.Read(func(st *State) {
		p := findProject(st, id)
		if p == nil {
			return
		}
		sum := summarize(st, p)
		var cols []*Collector
		for _, c := range st.Collectors {
			if c.ProjectID == p.ID {
				cc := *c
				cols = append(cols, &cc)
			}
		}
		var rules []*AlertRule
		for _, x := range st.Rules {
			if x.ProjectID == p.ID {
				rules = append(rules, x)
			}
		}
		var actions []*Action
		for _, x := range st.Actions {
			if x.ProjectID == p.ID {
				actions = append(actions, x)
			}
		}
		var alerts []Alert
		for i := len(st.Alerts) - 1; i >= 0; i-- {
			if st.Alerts[i].ProjectID == p.ID && (len(alerts) < 50 || st.Alerts[i].Status == "firing") {
				alerts = append(alerts, *st.Alerts[i])
			}
		}
		var servers []map[string]any
		for _, sv := range st.Servers {
			for _, res := range sum.Resources {
				if res.ServerID == sv.ID {
					servers = append(servers, publicServer(st, sv))
					break
				}
			}
		}
		out = map[string]any{"summary": sum, "collectors": nonNilAny(cols), "rules": nonNilAny(rules), "actions": nonNilAny(actions), "alerts": nonNilAny(alerts), "servers": nonNilAny(servers)}
	})
	if out == nil {
		return nil, notFound("项目不存在")
	}
	out["board"] = a.boardForRange(id, r.URL.Query().Get("range"))
	out["metrics"] = nonNil(a.Store.Metrics.Names(id))
	out["ingestUrl"] = a.PublicURL() + "/api/ingest/" + id
	return out, nil
}

func nonNilAny[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// Web UI ------------------------------------------------------------------------

func (a *App) webUI() http.Handler {
	sub, err := fs.Sub(webFS, "webui")
	if err != nil {
		log.Fatal(err)
	}
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeJSON(w, 404, map[string]string{"error": "not found"})
			return
		}
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p != "" {
			if _, err := fs.Stat(sub, p); err == nil {
				if strings.HasPrefix(p, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		// SPA fallback
		data, err := fs.ReadFile(sub, "index.html")
		if err != nil {
			http.Error(w, "web UI not bundled", 404)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(data)
	})
}

// installer state for oh-my-pi
var installer struct {
	sync.Mutex
	running bool
	log     limitedBuffer
	err     string
}

func (a *App) addServer(ctx context.Context, in Server) (map[string]any, error) {
	if in.Host == "" {
		return nil, badRequest("请填写 IP / 域名")
	}
	in.ID = NewID("srv")
	in.Name = orDefault(in.Name, in.Host)
	in.User = orDefault(in.User, "root")
	if in.Port == 0 {
		in.Port = 22
	}
	in.AuthType = "password"
	if strings.TrimSpace(in.PrivateKey) != "" {
		in.AuthType = "key"
	}
	in.Facts = map[string]string{}
	in.Tags = nonNil(in.Tags)
	in.CreatedAt = time.Now()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	res, err := a.SSH.Run(ctx, in, "echo pilothouse-ok", 20*time.Second)
	if err != nil || !strings.Contains(res.Stdout, "pilothouse-ok") {
		msg := "SSH 连接失败"
		if err != nil {
			msg += "：" + err.Error()
		}
		a.SSH.Drop(in.ID)
		return nil, badRequest(msg)
	}
	now := time.Now()
	in.Status, in.LastSeen = StatusOK, &now
	sv := in
	_ = a.Store.Write(func(st *State) error {
		st.Servers = append(st.Servers, &sv)
		return nil
	})
	go func() {
		_, _ = a.discoverServer(context.Background(), sv)
	}()
	a.Store.Changed("servers", "")
	a.Store.Log("", "server", "接入服务器 "+sv.Name)
	var out map[string]any
	a.Store.Read(func(st *State) { out = publicServer(st, &sv) })
	return out, nil
}

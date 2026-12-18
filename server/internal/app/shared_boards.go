package app

import (
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

// A link grants access to this projection only, never to the management API.
type SharedBoard struct {
	Design       *BoardDesign `json:"design,omitempty"`
	ID           string       `json:"id"`
	ProjectID    string       `json:"projectId"`
	Title        string       `json:"title"`
	Origin       string       `json:"origin"`
	Enabled      bool         `json:"enabled"`
	Path         string       `json:"path"`
	Architecture bool         `json:"architecture"`
	Tasks        bool         `json:"tasks"`
	Collectors   []string     `json:"collectorIds"`
	Servers      []string     `json:"serverIds"`
	Widgets      []string     `json:"widgetIds"`
	Tiles        []SharedTile `json:"tiles"`
}
type SharedTile struct {
	ProjectID string `json:"projectId,omitempty"`
	Title     string `json:"title"`
	Metric    string `json:"metric"`
	Type      string `json:"type"`
	Unit      string `json:"unit"`
}

// Presentation is independent of the access grant. Only explicit board code
// runs in an isolated widget frame, never the source dashboard's private view.
func (t SharedTile) key() string {
	if t.ProjectID != "" {
		return "tile:" + t.ProjectID + ":" + t.Metric
	}
	return "tile:" + t.Metric
}

type BoardDesign struct {
	Code           string                  `json:"code,omitempty"`
	Order          []string                `json:"order,omitempty"`
	Width          int                     `json:"width,omitempty"`
	Gap            int                     `json:"gap,omitempty"`
	Radius         int                     `json:"radius,omitempty"`
	Accent         string                  `json:"accent,omitempty"`
	Background     string                  `json:"background,omitempty"`
	DarkBackground string                  `json:"darkBackground,omitempty"`
	Sections       map[string]BoardSection `json:"sections,omitempty"`
	Cards          map[string]BoardCard    `json:"cards,omitempty"`
}
type BoardSection struct {
	Title   string `json:"title,omitempty"`
	Columns int    `json:"columns,omitempty"`
	Color   string `json:"color,omitempty"`
}
type BoardCard struct {
	Title  string `json:"title,omitempty"`
	Color  string `json:"color,omitempty"`
	Kind   string `json:"kind,omitempty"`
	Height int    `json:"height,omitempty"`
	Span   int    `json:"span,omitempty"`
	Code   string `json:"code,omitempty"`
}

var boardColor = regexp.MustCompile(`^(#[a-fA-F0-9]{6})?$`)

func validateDesign(b SharedBoard) error {
	d := b.Design
	if d == nil {
		return nil
	}
	in := func(v, min, max int) bool { return v == 0 || v >= min && v <= max }
	if !in(d.Width, 800, 2400) || !in(d.Gap, 4, 48) || !in(d.Radius, 1, 32) || !boardColor.MatchString(d.Accent) || !boardColor.MatchString(d.Background) || !boardColor.MatchString(d.DarkBackground) {
		return badRequest("看板宽度 800–2400，间距 4–48，圆角 1–32，颜色请用 #RRGGBB")
	}
	columns := map[string]int{"metrics": 8, "tasks": 5, "services": 3, "servers": 2, "architecture": 1, "charts": 4}
	for i, k := range d.Order {
		if columns[k] == 0 || slices.Contains(d.Order[:i], k) {
			return badRequest("看板区块未知或重复")
		}
	}
	for k, v := range d.Sections {
		if columns[k] == 0 || !in(v.Columns, 1, columns[k]) || len(v.Title) > 240 || !boardColor.MatchString(v.Color) {
			return badRequest("看板区块设置无效")
		}
	}
	if len(d.Code) > 512*1024 {
		return badRequest("看板代码超过 512 KiB")
	}
	total := 0
	for k, c := range d.Cards {
		if !slices.Contains(b.Widgets, k) && !slices.ContainsFunc(b.Tiles, func(t SharedTile) bool { return k == t.key() }) {
			return badRequest("请先选择要设置的组件")
		}
		total += len(c.Code)
		if !slices.Contains([]string{"", "line", "area", "bar"}, c.Kind) || !boardColor.MatchString(c.Color) || !in(c.Height, 64, 800) || !in(c.Span, 1, 8) || len(c.Title) > 240 || len(c.Code) > 32768 || total > 131072 {
			return badRequest("看板组件样式或代码长度无效")
		}
	}
	return nil
}

type ServiceDay struct {
	Day  int64 `json:"day"`
	OK   int   `json:"ok"`
	Warn int   `json:"warn"`
	Down int   `json:"down"`
}

func recordServiceDay(st *State, c *Collector, now time.Time) {
	if st.ServiceDays == nil {
		st.ServiceDays = map[string][]ServiceDay{}
	}
	day := beijingDay(now.Unix())
	days := st.ServiceDays[c.ID]
	for len(days) > 0 && days[0].Day < day-89 {
		days = days[1:]
	}
	if len(days) == 0 || days[len(days)-1].Day != day {
		days = append(days, ServiceDay{Day: day})
	}
	last := &days[len(days)-1]
	switch c.LastStatus {
	case StatusOK:
		last.OK++
	case StatusWarn:
		last.Warn++
	case StatusDown:
		last.Down++
	default:
		return
	}
	st.ServiceDays[c.ID] = days
}

func shareable(w *Widget) bool {
	if w == nil || (w.Type != "chart" && w.Type != "stat" && w.Type != "gauge") || w.Config["sources"] != nil {
		return false
	}
	pid := w.ProjectID
	local := func(cfg map[string]any) bool { p, _ := metricRef(pid, cfg, cfgStr(cfg, "metric")); return p == pid }
	if !local(w.Config) {
		return false
	}
	if series, ok := w.Config["series"].([]any); ok {
		for _, v := range series {
			switch x := v.(type) {
			case string:
				p, _ := metricRef(pid, w.Config, x)
				if p != pid {
					return false
				}
			case map[string]any:
				if !local(x) {
					return false
				}
			default:
				return false
			}
		}
	}
	return true
}

func (a *App) changeBoard(op, id string, b SharedBoard) (any, error) {
	if op == "list" {
		boards := []SharedBoard{}
		a.Store.Read(func(s *State) { boards = append(boards, s.SharedBoards...) })
		return boards, nil
	}
	design := b.Design
	err := a.Store.Write(func(s *State) error {
		if op == "save" {
			id = b.ID
		}
		i := slices.IndexFunc(s.SharedBoards, func(x SharedBoard) bool { return x.ID == id })
		if i < 0 && (id != "" || op != "save") {
			return notFound("看板不存在")
		}
		if op == "delete" {
			s.SharedBoards = slices.Delete(s.SharedBoards, i, i+1)
			return nil
		}
		if op == "save" {
			b.Title = strings.TrimSpace(b.Title)
			if b.Title == "" || len(b.Title) > 240 || (b.ProjectID != "" && findProject(s, b.ProjectID) == nil) {
				return badRequest("请填写看板名称并检查项目是否存在")
			}
			if b.ProjectID == "" && (b.Tasks || b.Architecture) {
				return badRequest("展示项目架构或业务日志时需要指定来源项目")
			}
			b.Origin = strings.TrimRight(strings.TrimSpace(b.Origin), "/")
			if b.Origin != "" {
				u, e := url.Parse(b.Origin)
				if e != nil || u.Hostname() == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(b.Origin, "#") || (u.Scheme != "http" && u.Scheme != "https") {
					return badRequest("请使用完整域名，例如 https://status.example.com")
				}
			}
			if len(b.Tiles)+len(b.Widgets)+len(b.Servers)+len(b.Collectors) > 1024 {
				return badRequest("看板项目过多")
			}
			for _, cid := range b.Collectors {
				if c := findCollector(s, cid); c == nil || c.ID != cid {
					return badRequest("采集器不存在")
				}
			}
			for _, sid := range b.Servers {
				if sv := findServer(s, sid); sv == nil || sv.ID != sid {
					return badRequest("服务器不存在")
				}
			}
			for _, wid := range b.Widgets {
				if !shareable(findWidget(s, wid)) {
					return badRequest("请选择有效的数值或趋势组件，也可用 tiles 自由组合各项目指标")
				}
			}
			metrics := map[string][]string{}
			for _, t := range b.Tiles {
				pid := orDefault(t.ProjectID, b.ProjectID)
				if _, ok := metrics[pid]; !ok {
					metrics[pid] = a.Store.Metrics.Names(pid)
				}
				if findProject(s, pid) == nil || (t.Type != "stat" && t.Type != "chart") || strings.TrimSpace(t.Title) == "" || strings.Contains(t.Metric, ":") || !slices.Contains(metrics[pid], t.Metric) {
					return badRequest("请核实指标来源、名称和标题")
				}
			}
			if i < 0 {
				b.ID = NewID("share")
				b.Path = ""
			} else {
				old := s.SharedBoards[i]
				b.Path = old.Path
				if b.Origin != old.Origin || (b.Tasks && (!old.Tasks || b.ProjectID != old.ProjectID)) {
					b.Path = ""
				}
			}
		} else {
			b = s.SharedBoards[i]
			switch op {
			case "design":
				b.Design = design
			case "disable":
				b.Enabled = false
			case "rotate":
				if !b.Enabled {
					return badRequest("看板尚未启用")
				}
				b.Path = ""
			default:
				return badRequest("未知操作")
			}
		}
		if op == "save" || op == "design" {
			if err := validateDesign(b); err != nil {
				return err
			}
		}
		if !b.Enabled {
			b.Path = ""
		} else if b.Path == "" {
			b.Path = "/status#" + NewSecret("sb_")
		}
		if i < 0 {
			s.SharedBoards = append(s.SharedBoards, b)
		} else {
			s.SharedBoards[i] = b
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if op == "delete" {
		return map[string]bool{"deleted": true}, nil
	}
	return b, nil
}

type boardRequest struct {
	Op    string      `json:"op"`
	ID    string      `json:"id"`
	Board SharedBoard `json:"board"`
}

func (a *App) registerSharedBoards(route func(string, handlerFunc, bool)) {
	route("GET /api/shared-boards", func(w http.ResponseWriter, r *http.Request) (any, error) {
		w.Header().Set("Cache-Control", "no-store")
		return a.changeBoard("list", "", SharedBoard{})
	}, true)
	route("POST /api/shared-boards", func(w http.ResponseWriter, r *http.Request) (any, error) {
		w.Header().Set("Cache-Control", "no-store")
		var req boardRequest
		if err := decode(r, &req); err != nil {
			return nil, err
		}
		return a.changeBoard(req.Op, req.ID, req.Board)
	}, true)
	route("POST /api/public/status", func(w http.ResponseWriter, r *http.Request) (any, error) {
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Robots-Tag", "noindex")
		r.Body = http.MaxBytesReader(w, r.Body, 512)
		var req struct {
			Token string `json:"token"`
		}
		if decode(r, &req) != nil || !strings.HasPrefix(req.Token, "sb_") {
			return nil, notFound("看板不可用")
		}
		return a.statusView(req.Token)
	}, false)
}

func sharedBoardTools() []ToolDef {
	return []ToolDef{{Name: "ph_boards", Label: "维护免登录看板", Description: "list 读取完整配置。可不选项目，自由混搭所有项目的 widgetIds、collectorIds、serverIds 和带 projectId 的 tiles。design.code 可直接编写整页 JSX function Widget({ctx})，ctx.widget 包含 cards、services、servers、logs、graph。design 传顶层 id 和 board.design，仅替换页面布局、样式和组件渲染，沿用链接和公开范围。save 完整保存 board，更新保留 id。enabled=true 发布，返回 origin + path（origin 为空用服务端域名）。tasks 公开业务任务名、进度与消息，须用户明确同意。rotate 换链接，disable 停用，delete 删除。", Parameters: obj(map[string]any{
		"op": pEnum("操作", "list", "save", "design", "rotate", "disable", "delete"), "id": pStr("design/rotate/disable/delete 的看板 ID"),
		"board": pFreeObj("save 时传 {id?,projectId?,title,enabled,origin?,architecture,tasks,serverIds:[],collectorIds:[],widgetIds:[],tiles:[{projectId?,metric,title,unit,type:stat|chart}]}，projectId 仅用作默认指标来源和可选日志或架构来源。design={code?,order:[metrics/tasks/services/servers/architecture/charts],width,gap,radius,accent,background,darkBackground,sections:{区块名:{title,columns,color}},cards:{组件ID或tile:指标名:{title,span,height,color,kind:line|area|bar,code:独立的公开 JSX function Widget({ctx})，只读 ctx.widget 和 ctx.lines}}}。颜色 #RRGGBB。"),
	}, "op")}}
}
func (a *App) boardTool(args map[string]any) (string, error) {
	var req boardRequest
	raw, err := json.Marshal(args)
	if err != nil {
		return "", err
	}
	if err = json.Unmarshal(raw, &req); err != nil {
		return "", err
	}
	result, err := a.changeBoard(req.Op, req.ID, req.Board)
	if err != nil {
		return "", err
	}
	return toJSON(result), nil
}

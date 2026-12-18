package app

import (
	"encoding/json"
	"net/netip"
	"regexp"
	"slices"
	"time"
)

var boardIPv4 = regexp.MustCompile(`[0-9]{1,3}(?:\.[0-9]{1,3}){3}`)
var boardIPv6 = regexp.MustCompile(`[a-fA-F0-9:]*:[a-fA-F0-9:]+:[a-fA-F0-9:.]*`)

func boardText(s string) string {
	s = keyContext.ReplaceAllString(s, "$1••••")
	s = boardIPv6.ReplaceAllStringFunc(s, func(v string) string {
		if _, err := netip.ParseAddr(v); err == nil {
			return "••••:••••"
		}
		return v
	})
	return boardIPv4.ReplaceAllString(s, "•••.•••.•••.•••")
}

func boardVitals(c *Collector) map[string]float64 {
	vals := map[string]float64{}
	for _, key := range []string{"cpu_pct", "mem_pct", "mem_total_mb", "mem_used_mb", "mem_mb", "disk_pct", "disk_total_gb", "disk_free_gb", "containers_running"} {
		if v, ok := c.LastValues[key]; ok {
			vals[key] = v
		}
	}
	return vals
}

func boardStatus(c *Collector, now time.Time) string {
	if !c.Enabled || c.LastRun == nil || (c.Interval > 0 && now.Sub(*c.LastRun) > time.Duration(max(90, c.Interval*3))*time.Second) {
		return StatusUnknown
	}
	return orDefault(c.LastStatus, StatusUnknown)
}

func sharedGraph(st *State, pid string) map[string]any {
	nodes := []map[string]any{}
	for _, r := range projectResources(st, pid) {
		nodes = append(nodes, map[string]any{"id": r.ID, "kind": r.Kind, "provider": boardText(r.Provider), "name": boardText(r.Name), "serverId": r.ServerID, "upstream": r.Upstream, "container": boardText(r.Container), "projectIds": []string{}, "endpoint": ""})
	}
	var topology *topologyConfig
	if w := graphWidget(st, pid); w != nil {
		raw, _ := json.Marshal(w.Config["topology"])
		var cfg topologyConfig
		if json.Unmarshal(raw, &cfg) == nil && cfg.Groups != nil && cfg.Links != nil {
			for i, g := range cfg.Groups {
				cfg.Groups[i] = topologyGroup{Name: boardText(g.Name), EntryLabel: boardText(g.EntryLabel), ResourceIDs: g.ResourceIDs, Legacy: g.Legacy}
			}
			for i, l := range cfg.Links {
				cfg.Links[i].Label = boardText(l.Label)
			}
			topology = &cfg
		}
	}
	return map[string]any{"resources": nodes, "config": topology}
}

// Snapshot only selected fields. The widget resolver acquires the store lock
// itself, so resolve detached copies after releasing our read lock.
func (a *App) statusView(token string) (any, error) {
	now := time.Now()
	type row = map[string]any
	var b SharedBoard
	var graph row
	widgets := []Widget{}
	tasks := []Task{}
	services := []row{}
	hosts := []row{}
	a.Store.Read(func(st *State) {
		for _, item := range st.SharedBoards {
			if item.Enabled && item.Path == "/status#"+token && (item.ProjectID == "" || findProject(st, item.ProjectID) != nil) {
				b = item
				break
			}
		}
		if !b.Enabled {
			return
		}
		if b.Architecture {
			graph = sharedGraph(st, b.ProjectID)
		}
		for _, id := range b.Collectors {
			c := findCollector(st, id)
			if c == nil || c.ID != id {
				continue
			}
			entry := row{"name": boardText(c.Name), "status": boardStatus(c, now), "lastRun": c.LastRun, "duration": c.LastDuration, "days": slices.Clone(st.ServiceDays[id]), "type": c.Type}
			if b.Architecture {
				entry["resourceId"] = c.ResourceID
				if c.Type == "docker" {
					entry["lastValues"] = boardVitals(c)
					entry["enabled"] = c.Enabled
					entry["config"] = row{"serverId": c.Config["serverId"]}
				}
			}
			services = append(services, entry)
		}
		for _, id := range b.Servers {
			sv := findServer(st, id)
			if sv == nil || sv.ID != id {
				continue
			}
			host := row{"id": id, "name": boardText(sv.Name), "host": "•••.•••.•••.•••", "status": sv.Status}
			var monitor *Collector
			for _, c := range st.Collectors {
				if c.Enabled && c.Type == "server" && c.Config["serverId"] == id && c.LastRun != nil && (monitor == nil || c.LastRun.After(*monitor.LastRun)) {
					monitor = c
				}
			}
			if monitor != nil {
				host["monitor"] = row{"lastRun": monitor.LastRun, "lastValues": boardVitals(monitor)}
				host["status"] = boardStatus(monitor, now)
			}
			hosts = append(hosts, host)
		}
		if b.Tasks {
			for _, t := range st.Tasks {
				if t.ProjectID == b.ProjectID {
					tasks = append(tasks, *t)
				}
			}
		}
		for _, wid := range b.Widgets {
			if w := findWidget(st, wid); shareable(w) {
				var copy Widget
				raw, e := json.Marshal(w)
				if e == nil && json.Unmarshal(raw, &copy) == nil && shareable(&copy) {
					widgets = append(widgets, copy)
				}
			}
		}
	})
	if !b.Enabled {
		return nil, notFound("看板不可用")
	}
	slices.SortFunc(tasks, func(x, y Task) int { return y.UpdatedAt.Compare(x.UpdatedAt) })
	logs := []row{}
	for _, t := range tasks[:min(50, len(tasks))] {
		logs = append(logs, row{"id": t.ID, "name": boardText(t.Name), "group": boardText(t.Group), "externalId": boardText(t.ExternalID), "message": boardText(t.Message), "status": boardText(t.Status), "progress": t.Progress, "updatedAt": t.UpdatedAt, "startedAt": t.StartedAt, "finishedAt": t.FinishedAt})
	}
	for _, t := range b.Tiles {
		widgets = append(widgets, Widget{ID: t.key(), Type: t.Type, Title: t.Title, ProjectID: orDefault(t.ProjectID, b.ProjectID), Config: row{"unit": t.Unit, "metric": t.Metric}})
	}
	cards := []row{}
	for _, w := range widgets {
		d := a.widgetData(&w, "24h", now)
		card := row{"id": w.ID, "title": boardText(w.Title), "unit": boardText(cfgStr(w.Config, "unit")), "type": w.Type, "value": d["value"], "spark": d["spark"]}
		if b.Design != nil {
			if style, ok := b.Design.Cards[w.ID]; ok {
				style.Title = boardText(style.Title)
				card["style"] = style
			}
		}
		if w.Type == "chart" {
			series := []row{}
			lines, _ := d["series"].([]row)
			for _, line := range lines {
				series = append(series, row{"label": boardText(cfgStr(line, "label")), "points": line["points"]})
			}
			card["series"] = series
		}
		cards = append(cards, card)
	}
	payload := row{"title": boardText(b.Title), "at": now, "services": services, "servers": hosts, "graph": graph, "cards": cards, "logs": logs, "tasks": b.Tasks}
	if b.Design != nil {
		design := *b.Design
		design.Cards = nil
		design.Sections = map[string]BoardSection{}
		for key, section := range b.Design.Sections {
			section.Title = boardText(section.Title)
			design.Sections[key] = section
		}
		payload["design"] = design
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	// Also remove credential values known to the host if echoed in a job message.
	clean := json.RawMessage(a.redactExternal(string(raw)))
	if !json.Valid(clean) {
		return nil, badRequest("看板包含无效数据")
	}
	return clean, nil
}

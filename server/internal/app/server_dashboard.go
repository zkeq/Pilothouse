package app

import (
	"encoding/json"
	"net/http"
)

// Read the saved diagrams in one snapshot. A shared resource keeps its ID
// across projects and the client merges matching nodes and directed edges.
func (a *App) serverDashboard(_ http.ResponseWriter, r *http.Request) (any, error) {
	var result any
	a.Store.Read(func(s *State) {
		sv := findServer(s, r.PathValue("id"))
		if sv == nil {
			return
		}
		server := publicServer(s, sv)
		projects := []map[string]any{}
		samples := []Collector{}
		ids := server["projectIds"].([]string)
		for _, p := range s.Projects {
			if !contains(ids, p.ID) {
				continue
			}
			sum := summarize(s, p)
			var topology topologyConfig
			if w := graphWidget(s, p.ID); w != nil && w.Config["topology"] != nil {
				raw, _ := json.Marshal(w.Config["topology"])
				if json.Unmarshal(raw, &topology) != nil {
					topology = topologyConfig{}
				}
			}
			local := map[string]bool{}
			resources := []*Resource{}
			for _, r := range sum.Resources {
				if r.ServerID != sv.ID || r.Kind == "server" || r.Kind == "cdn" || r.Kind == "domain" || r.Kind == "origin" {
					continue
				}
				local[r.ID] = true
				copy := *r
				resources = append(resources, &copy)
			}
			for _, r := range resources {
				if !local[r.Upstream] {
					r.Upstream = ""
				}
			}
			cols := []CollectorBrief{}
			for _, c := range sum.Collectors {
				if local[c.ResourceID] {
					cols = append(cols, c)
				}
			}
			// Keep all local nodes, but never infer a new edge via an external service.
			var graph any
			if topology.Links != nil {
				g := topologyConfig{Groups: []topologyGroup{}, Links: []topologyLink{}}
				for _, gr := range topology.Groups {
					group := topologyGroup{Name: gr.Name}
					for _, id := range gr.ResourceIDs {
						if local[id] {
							group.ResourceIDs = append(group.ResourceIDs, id)
						}
					}
					if len(group.ResourceIDs) > 0 {
						g.Groups = append(g.Groups, group)
					}
				}
				for _, edge := range topology.Links {
					if local[edge.From] && local[edge.To] {
						g.Links = append(g.Links, edge)
					}
				}
				graph = g
			}
			projects = append(projects, map[string]any{
				"id": p.ID, "name": p.Name, "status": sum.Status, "openAlerts": sum.OpenAlerts,
				"resources": resources, "collectors": cols, "topology": graph,
			})
		}
		for _, c := range s.Collectors {
			if c.Config["serverId"] != sv.ID || !contains(ids, c.ProjectID) || !c.Enabled || c.Type != "docker" {
				continue
			}
			copy := *c
			copy.Config = map[string]string{"serverId": c.Config["serverId"]}
			copy.LastData = nil
			samples = append(samples, copy)
		}
		result = map[string]any{"server": server, "projects": projects, "samples": samples}
	})
	if result == nil {
		return nil, notFound("服务器不存在")
	}
	return result, nil
}

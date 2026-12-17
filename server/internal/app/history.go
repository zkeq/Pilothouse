package app

import (
	"net/http"
	"sort"
	"strconv"
	"strings"
)

func historyLimit(r *http.Request) int {
	n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if n < 1 {
		return 12
	}
	return min(n, 100)
}

// Session summaries stay compatible with older clients. The cursor is a
// session ID, so updates or newly created sessions do not shift offsets.
func (a *App) listSessions(_ http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	var sessions []map[string]any
	search := strings.ToLower(strings.TrimSpace(q.Get("q")))
	a.Store.Read(func(st *State) {
		list := make([]*AgentSession, 0, len(st.Sessions))
		for _, s := range st.Sessions {
			if (q.Get("all") == "1" || s.ProjectID == q.Get("project")) && strings.Contains(strings.ToLower(s.Title), search) {
				list = append(list, s)
			}
		}
		sort.SliceStable(list, func(i, j int) bool { return list[i].UpdatedAt.After(list[j].UpdatedAt) })
		after := q.Get("before")
		for _, s := range list {
			if after != "" {
				if after == s.ID {
					after = ""
				}
				continue
			}
			sessions = append(sessions, map[string]any{"id": s.ID, "projectId": s.ProjectID, "title": s.Title, "createdAt": s.CreatedAt, "updatedAt": s.UpdatedAt, "items": len(s.Items)})
			if len(sessions) >= historyLimit(r) {
				break
			}
		}
	})
	return nonNilAny(sessions), nil
}

// Read from the end of a stable snapshot. An in-progress assistant block is
// part of the same page budget as completed items.
func (a *App) sessionPage(_ http.ResponseWriter, r *http.Request) (any, error) {
	var session AgentSession
	a.Store.Read(func(st *State) {
		if s := findSession(st, r.PathValue("id")); s != nil {
			session = *s
			session.Items = append([]ChatItem(nil), s.Items...)
		}
	})
	if session.ID == "" {
		return nil, notFound("会话不存在")
	}
	busy := a.Agents.liveSnapshot(&session)
	end := len(session.Items)
	if cursor := r.URL.Query().Get("before"); cursor != "" {
		for end > 0 && session.Items[end-1].ID != cursor {
			end--
		}
		if end == 0 {
			return nil, apiError{410, "更早的记录已不在保留范围内"}
		}
		end--
	}
	start := max(0, end-historyLimit(r))
	session.Items = nonNilAny(session.Items[start:end])
	return map[string]any{"session": session, "busy": busy, "hasMore": start > 0}, nil
}

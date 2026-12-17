package app

import (
	"net/http"
	"slices"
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
			turns := 0
			for i := range s.Items {
				if s.Items[i].Role == "user" {
					turns++
				}
			}
			sessions = append(sessions, map[string]any{"turns": turns, "id": s.ID, "projectId": s.ProjectID, "title": s.Title, "createdAt": s.CreatedAt, "updatedAt": s.UpdatedAt, "items": len(s.Items)})
			if len(sessions) >= historyLimit(r) {
				break
			}
		}
	})
	return nonNilAny(sessions), nil
}

// Page at user messages. Tools, forms and assistant fragments stay with their question.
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
	q := r.URL.Query()
	start := end
	if q.Has("limit") && !q.Has("turns") {
		// Older clients explicitly request a count of individual items.
		start = max(0, end-historyLimit(r))
	} else {
		turns, _ := strconv.Atoi(q.Get("turns"))
		if turns < 1 || turns > 100 {
			turns = 6
		}
		if busy && !q.Has("before") {
			turns++
		}
		for start > 0 && turns > 0 {
			start--
			if session.Items[start].Role == "user" {
				turns--
			}
		}
	}
	session.Items = nonNilAny(session.Items[start:end])
	return map[string]any{"session": session, "busy": busy, "hasMore": start > 0}, nil
}

func (a *App) editSession(_ http.ResponseWriter, r *http.Request) (any, error) {
	id := r.PathValue("id")
	var in struct {
		Title string `json:"title"`
	}
	remove := r.Method == http.MethodDelete
	if !remove {
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		in.Title = strings.TrimSpace(in.Title)
		if in.Title == "" || len([]rune(in.Title)) > 100 {
			return nil, badRequest("标题需为 1 至 100 个字")
		}
	}
	err := a.Store.Write(func(st *State) error {
		i := slices.IndexFunc(st.Sessions, func(s *AgentSession) bool { return s.ID == id })
		if i < 0 {
			return notFound("会话不存在")
		}
		if remove {
			st.Sessions = slices.Delete(st.Sessions, i, i+1)
		} else {
			st.Sessions[i].Title = in.Title
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if remove {
		m := a.Agents
		m.mu.Lock()
		ls := m.live[id]
		delete(m.live, id)
		m.mu.Unlock()
		if ls != nil {
			ls.mu.Lock()
			if ls.cancel != nil {
				ls.cancel()
			}
			if ls.omp != nil {
				ls.omp.kill()
			}
			for k, ch := range ls.waiters {
				delete(ls.waiters, k)
				close(ch)
			}
			ls.mu.Unlock()
		}
	}
	if err := a.Store.Flush(); err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

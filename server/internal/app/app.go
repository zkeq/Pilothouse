package app

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// App wires all subsystems together.
type App struct {
	updater   updater
	Store     *Store
	SSH       *SSHPool
	Scheduler *Scheduler
	Alerts    *AlertEngine
	Agents    *AgentManager
	Version   string
	stop      chan struct{}
}

func NewApp(dataDir, version string) (*App, error) {
	st, err := OpenStore(dataDir)
	if err != nil {
		return nil, err
	}
	a := &App{Store: st, Version: version, stop: make(chan struct{})}
	a.SSH = NewSSHPool(st)
	a.Scheduler = NewScheduler(a)
	a.Alerts = NewAlertEngine(a)
	a.Agents = NewAgentManager(a)
	a.ensureLocalServer()
	return a, nil
}

func (a *App) Hub() *Hub { return a.Store.Hub }

func (a *App) Start() {
	go a.Store.RunPersistence(a.stop)
	go a.Scheduler.Run(a.stop)
	go a.Agents.ReapIdle(a.stop)
}

func (a *App) Shutdown() {
	close(a.stop)
	a.Agents.StopAll()
	time.Sleep(300 * time.Millisecond)
	a.Store.Flush()
	a.Store.Metrics.Save()
}

// ensureLocalServer registers the host Pilothouse runs on, so its own health can be monitored.
func (a *App) ensureLocalServer() {
	_ = a.Store.Write(func(st *State) error {
		for _, sv := range st.Servers {
			if sv.AuthType == "local" {
				return nil
			}
		}
		host := st.Settings.InstanceName
		st.Servers = append(st.Servers, &Server{ID: "local", Name: "本机 (" + host + ")", Host: "127.0.0.1", User: "-", AuthType: "local",
			Tags: []string{"pilothouse"}, Facts: map[string]string{}, Status: StatusUnknown, CreatedAt: time.Now()})
		return nil
	})
}

func (a *App) serverCopy(id string) (Server, bool) {
	var sv Server
	var ok bool
	a.Store.Read(func(st *State) {
		if x := findServer(st, id); x != nil {
			sv = *x
			sv.Facts = copyMap(x.Facts)
			ok = true
		}
	})
	return sv, ok
}

// Tasks ------------------------------------------------------------------------

var terminalTask = map[string]bool{"success": true, "failed": true, "cancelled": true}

func normalizeTaskStatus(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "ok", "done", "succeeded", "success", "completed", "complete", "passed":
		return "success"
	case "fail", "failed", "error", "errored", "crashed", "timeout":
		return "failed"
	case "running", "started", "in_progress", "processing", "active":
		return "running"
	case "cancelled", "canceled", "skipped", "aborted":
		return "cancelled"
	case "", "queued", "pending", "waiting", "scheduled":
		return "queued"
	}
	return strings.ToLower(s)
}

// UpsertTask records a task status report and raises an alert on failure.
func (a *App) UpsertTask(projectID string, in Task) (Task, error) {
	in.Status = normalizeTaskStatus(in.Status)
	if in.ExternalID == "" && in.ID == "" {
		in.ExternalID = fmt.Sprintf("%s-%d", strings.ReplaceAll(orDefault(in.Name, "task"), " ", "-"), time.Now().UnixNano())
	}
	now := time.Now()
	var out Task
	var prevStatus string
	err := a.Store.Write(func(st *State) error {
		if findProject(st, projectID) == nil {
			return fmt.Errorf("project %s not found", projectID)
		}
		var t *Task
		for _, x := range st.Tasks {
			if x.ProjectID == projectID && ((in.ID != "" && x.ID == in.ID) || (in.ExternalID != "" && x.ExternalID == in.ExternalID)) {
				t = x
				break
			}
		}
		if t == nil {
			t = &Task{ID: NewID("tsk"), ProjectID: projectID, ExternalID: in.ExternalID}
			st.Tasks = append(st.Tasks, t)
		}
		prevStatus = t.Status
		if in.Name != "" {
			t.Name = in.Name
		}
		if in.Group != "" {
			t.Group = in.Group
		}
		if in.Message != "" {
			t.Message = in.Message
		}
		t.Status = in.Status
		if in.Progress > 0 {
			t.Progress = in.Progress
		}
		if t.Status == "running" && t.StartedAt == nil {
			ts := now
			if in.StartedAt != nil {
				ts = *in.StartedAt
			}
			t.StartedAt = &ts
		}
		if terminalTask[t.Status] {
			if t.FinishedAt == nil {
				ts := now
				if in.FinishedAt != nil {
					ts = *in.FinishedAt
				}
				t.FinishedAt = &ts
			}
			if t.Status == "success" {
				t.Progress = 100
			}
			if t.StartedAt == nil {
				t.StartedAt = t.FinishedAt
			}
		}
		t.UpdatedAt = now
		out = *t
		pruneTasks(st, projectID)
		return nil
	})
	if err != nil {
		return out, err
	}
	a.Hub().Publish("global", Event{Type: "task", Data: out})
	name := orDefault(out.Name, out.ExternalID)
	if out.Status == "failed" && prevStatus != "failed" {
		a.Alerts.Fire(projectID, "task:"+projectID+":"+out.ExternalID, "critical", "任务失败："+name, orDefault(out.Message, "无错误信息"))
	} else if out.Status == "success" && prevStatus == "failed" {
		a.Alerts.Resolve("task:" + projectID + ":" + out.ExternalID)
	}
	if prevStatus != out.Status && terminalTask[out.Status] {
		label := map[string]string{"success": "完成", "failed": "失败", "cancelled": "取消"}[out.Status]
		a.Store.Log(projectID, "task", fmt.Sprintf("任务%s：%s", label, name))
	}
	return out, nil
}

func pruneTasks(st *State, projectID string) {
	count := 0
	for _, t := range st.Tasks {
		if t.ProjectID == projectID {
			count++
		}
	}
	if count <= 3000 {
		return
	}
	sort.SliceStable(st.Tasks, func(i, j int) bool { return st.Tasks[i].UpdatedAt.Before(st.Tasks[j].UpdatedAt) })
	drop := count - 2500
	out := st.Tasks[:0]
	for _, t := range st.Tasks {
		if drop > 0 && t.ProjectID == projectID && terminalTask[t.Status] {
			drop--
			continue
		}
		out = append(out, t)
	}
	st.Tasks = out
}

// RunningTasks counts tasks still queued or running, optionally limited to a group.
func (a *App) RunningTasks(projectID, group string) []Task {
	var out []Task
	stale := time.Now().Add(-6 * time.Hour)
	a.Store.Read(func(st *State) {
		for _, t := range st.Tasks {
			if t.ProjectID != projectID || terminalTask[t.Status] {
				continue
			}
			if t.Status == "queued" && t.UpdatedAt.Before(stale) {
				continue
			}
			if group != "" && t.Group != group {
				continue
			}
			out = append(out, *t)
		}
	})
	return out
}

// Project health -----------------------------------------------------------------

type ProjectSummary struct {
	Project      *Project         `json:"project"`
	Status       string           `json:"status"`
	Resources    []*Resource      `json:"resources"`
	Collectors   []CollectorBrief `json:"collectors"`
	OpenAlerts   int              `json:"openAlerts"`
	Tasks24h     map[string]int   `json:"tasks24h"`
	Pinned       []*Widget        `json:"pinned"`
	LastActivity *Activity        `json:"lastActivity,omitempty"`
}

type CollectorBrief struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Type       string     `json:"type"`
	ResourceID string     `json:"resourceId,omitempty"`
	Status     string     `json:"status"`
	Message    string     `json:"message"`
	LastRun    *time.Time `json:"lastRun,omitempty"`
}

func worstStatus(a, b string) string {
	rank := map[string]int{StatusUnknown: 0, StatusOK: 1, StatusWarn: 2, StatusDown: 3}
	if a == "" {
		return b
	}
	if rank[b] > rank[a] {
		return b
	}
	return a
}

// summarize must be called with the read lock held.
func summarize(st *State, p *Project) ProjectSummary {
	sum := ProjectSummary{Project: p, Status: StatusUnknown, Tasks24h: map[string]int{}}
	for _, r := range st.Resources {
		if contains(r.ProjectIDs, p.ID) {
			sum.Resources = append(sum.Resources, r)
		}
	}
	anyOK := false
	for _, c := range st.Collectors {
		if c.ProjectID != p.ID || !c.Enabled {
			continue
		}
		cs := orDefault(c.LastStatus, StatusUnknown)
		sum.Collectors = append(sum.Collectors, CollectorBrief{ID: c.ID, Name: c.Name, Type: c.Type, ResourceID: c.ResourceID, Status: cs, Message: c.LastMessage, LastRun: c.LastRun})
		if cs == StatusOK {
			anyOK = true
		}
		if cs == StatusWarn || cs == StatusDown {
			sum.Status = worstStatus(sum.Status, cs)
		}
	}
	if sum.Status == StatusUnknown && anyOK {
		sum.Status = StatusOK
	}
	for _, al := range st.Alerts {
		if al.ProjectID == p.ID && al.Status == "firing" {
			sum.OpenAlerts++
			if al.Severity == "critical" {
				sum.Status = worstStatus(sum.Status, StatusDown)
			} else {
				sum.Status = worstStatus(sum.Status, StatusWarn)
			}
		}
	}
	since := time.Now().Add(-24 * time.Hour)
	for _, t := range st.Tasks {
		if t.ProjectID == p.ID && t.UpdatedAt.After(since) {
			sum.Tasks24h[t.Status]++
			sum.Tasks24h["total"]++
		}
	}
	for _, w := range st.Widgets {
		if w.ProjectID == p.ID && w.Pinned {
			sum.Pinned = append(sum.Pinned, w)
		}
	}
	sort.Slice(sum.Pinned, func(i, j int) bool { return sum.Pinned[i].Order < sum.Pinned[j].Order })
	for i := len(st.Activity) - 1; i >= 0; i-- {
		if st.Activity[i].ProjectID == p.ID {
			sum.LastActivity = st.Activity[i]
			break
		}
	}
	if sum.Resources == nil {
		sum.Resources = []*Resource{}
	}
	if sum.Collectors == nil {
		sum.Collectors = []CollectorBrief{}
	}
	if sum.Pinned == nil {
		sum.Pinned = []*Widget{}
	}
	return sum
}

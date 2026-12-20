package app

import (
	"compress/gzip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Store keeps all state in memory and persists it to disk as JSON.
// The data set (dozens of projects) is small enough that a single file with
// atomic rewrites is simpler and more robust than an embedded database.
type Store struct {
	mu      sync.RWMutex
	dir     string
	st      *State
	dirty   bool
	Metrics *Metrics
	Hub     *Hub
}

func NewID(prefix string) string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return prefix + "_" + hex.EncodeToString(b)
}

func NewSecret(prefix string) string {
	b := make([]byte, 24)
	_, _ = rand.Read(b)
	return prefix + hex.EncodeToString(b)
}

func NewUUID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func OpenStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, Hub: NewHub()}
	st := &State{Version: 2}
	data, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err == nil {
		if err := json.Unmarshal(data, st); err != nil {
			return nil, fmt.Errorf("state.json is corrupt: %w", err)
		}
		// Only remove the exact preset that v0.1.21 saved automatically.
		// Edited and appended notes belong to the user.
		const legacyMemoryPreset = "排查问题先看已有监控、告警和发布记录。禁止扫盘、递归统计目录、压测或执行可能拖垮服务器的命令。遇到高负载、超时或我叫停时，立即停止主动探测，不要换命令重试。证据不够就说明还不能确定。"
		if st.Version < 2 {
			if st.Settings.GlobalMemory == legacyMemoryPreset {
				st.Settings.GlobalMemory = ""
			}
			st.Version = 2
			s.dirty = true
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	} else {
		st.Settings.ApprovalMode = engineDefaultApproval
	}
	if st.Token == "" {
		st.Token = NewSecret("ph_")
		s.dirty = true
	}
	if st.removeExpiredKeys(time.Now()) {
		s.dirty = true
	}
	applyDefaults(st)
	s.st = st
	s.Metrics = LoadMetrics(filepath.Join(dir, "metrics.json.gz"))
	if s.dirty {
		if err := s.saveNow(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func applyDefaults(st *State) {
	if st.Settings.ApprovalMode != engineDefaultApproval {
		st.Settings.ApprovalMode = approvalMode(st.Settings.ApprovalMode)
	}
	if st.Settings.Engine == "" {
		st.Settings.Engine = "auto"
	}
	if st.Settings.DefaultInterval <= 0 {
		st.Settings.DefaultInterval = 300
	}
	if st.Settings.ModelProtocol == "" {
		st.Settings.ModelProtocol = "openai"
	}
	if st.Settings.ThinkingLevel == "" {
		st.Settings.ThinkingLevel = "medium"
	}
	if st.Settings.InstanceName == "" {
		host, _ := os.Hostname()
		st.Settings.InstanceName = host
	}
	for _, p := range st.Projects {
		if p.IngestToken == "" {
			p.IngestToken = NewSecret("ing_")
		}
		if p.Tags == nil {
			p.Tags = []string{}
		}
	}
	for _, c := range st.Collectors {
		if c.Type != "push" && c.FailAfter < probeAttempts {
			c.FailAfter = probeAttempts
			c.FailCount = 0
		}
		// Older versions recorded every probe, including live refreshes.
		if c.LastRecorded == nil {
			c.LastRecorded = c.LastRun
		}
		if c.Config == nil {
			c.Config = map[string]string{}
		}
	}
	for _, sv := range st.Servers {
		if sv.Status == "" {
			sv.Status = StatusUnknown
		}
	}
}

func (s *Store) Dir() string { return s.dir }

// Read runs fn with a read lock. fn must not retain pointers past return.
func (s *Store) Read(fn func(st *State)) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	fn(s.st)
}

// Write runs fn with the write lock and schedules a save.
func (s *Store) Write(fn func(st *State) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := fn(s.st); err != nil {
		return err
	}
	s.dirty = true
	return nil
}

func (s *Store) Token() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.st.Token
}

func (s *Store) ResetToken() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.st.Token = NewSecret("ph_")
	s.st.ExternalKeys = nil
	s.dirty = true
	return s.st.Token
}

func (s *Store) saveNow() error {
	data, err := json.MarshalIndent(s.st, "", "  ")
	if err != nil {
		return err
	}
	tmp := filepath.Join(s.dir, "state.json.tmp")
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, filepath.Join(s.dir, "state.json")); err != nil {
		return err
	}
	s.dirty = false
	return nil
}

// Flush persists state if it changed.
func (s *Store) Flush() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.st.removeExpiredKeys(time.Now()) {
		s.dirty = true
	}
	if !s.dirty {
		return nil
	}
	err := s.saveNow()
	if err != nil {
		log.Printf("save state: %v", err)
	}
	return err
}

// RunPersistence periodically writes state and metrics to disk.
func (s *Store) RunPersistence(stop <-chan struct{}) {
	t := time.NewTicker(2 * time.Second)
	mt := time.NewTicker(60 * time.Second)
	defer t.Stop()
	defer mt.Stop()
	for {
		select {
		case <-t.C:
			s.Flush()
		case <-mt.C:
			s.Metrics.Save()
		case <-stop:
			s.Flush()
			s.Metrics.Save()
			return
		}
	}
}

// Activity log ---------------------------------------------------------------

func (s *Store) Log(projectID, kind, text string) {
	a := &Activity{ID: NewID("act"), ProjectID: projectID, Kind: kind, Text: text, At: time.Now()}
	_ = s.Write(func(st *State) error {
		st.Activity = append(st.Activity, a)
		if len(st.Activity) > 600 {
			st.Activity = st.Activity[len(st.Activity)-500:]
		}
		return nil
	})
	s.Hub.Publish("global", Event{Type: "activity", Data: a})
}

// Changed tells connected clients that a kind of entity changed.
func (s *Store) Changed(kind, projectID string) {
	s.Hub.Publish("global", Event{Type: "changed", Data: map[string]string{"kind": kind, "projectId": projectID}})
}

// Lookup helpers; callers must hold a lock. -----------------------------------

func findProject(st *State, id string) *Project {
	for _, p := range st.Projects {
		if p.ID == id || strings.EqualFold(p.Name, id) {
			return p
		}
	}
	return nil
}

func findServer(st *State, id string) *Server {
	for _, sv := range st.Servers {
		if sv.ID == id || strings.EqualFold(sv.Name, id) || sv.Host == id {
			return sv
		}
	}
	return nil
}

func findResource(st *State, id string) *Resource {
	for _, r := range st.Resources {
		if r.ID == id {
			return r
		}
	}
	return nil
}

func findCollector(st *State, id string) *Collector {
	for _, c := range st.Collectors {
		if c.ID == id {
			return c
		}
	}
	return nil
}

func findWidget(st *State, id string) *Widget {
	for _, w := range st.Widgets {
		if w.ID == id {
			return w
		}
	}
	return nil
}

func findSession(st *State, id string) *AgentSession {
	for _, s := range st.Sessions {
		if s.ID == id {
			return s
		}
	}
	return nil
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func removeString(list []string, v string) []string {
	out := list[:0]
	for _, x := range list {
		if x != v {
			out = append(out, x)
		}
	}
	return out
}

// Metrics --------------------------------------------------------------------

type Point struct {
	T int64   `json:"t"`
	V float64 `json:"v"`
}

type Metrics struct {
	mu     sync.RWMutex
	path   string
	Series map[string][]Point `json:"series"` // key: projectID + "|" + metric
	dirty  bool
}

const metricRetention = 30 * 24 * time.Hour
const metricMaxPoints = 20000

func metricKey(projectID, name string) string { return projectID + "|" + name }

func LoadMetrics(path string) *Metrics {
	m := &Metrics{path: path, Series: map[string][]Point{}}
	f, err := os.Open(path)
	if err != nil {
		return m
	}
	defer f.Close()
	zr, err := gzip.NewReader(f)
	if err != nil {
		log.Printf("metrics: %v", err)
		return m
	}
	defer zr.Close()
	var data struct {
		Series map[string][]Point `json:"series"`
	}
	if err := json.NewDecoder(zr).Decode(&data); err != nil {
		log.Printf("metrics: %v", err)
		return m
	}
	if data.Series != nil {
		m.Series = data.Series
	}
	return m
}

func (m *Metrics) Save() {
	m.mu.Lock()
	if !m.dirty {
		m.mu.Unlock()
		return
	}
	data, err := json.Marshal(struct {
		Series map[string][]Point `json:"series"`
	}{m.Series})
	m.dirty = false
	m.mu.Unlock()
	if err != nil {
		log.Printf("metrics marshal: %v", err)
		return
	}
	tmp := m.path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		log.Printf("metrics save: %v", err)
		return
	}
	zw := gzip.NewWriter(f)
	_, _ = zw.Write(data)
	_ = zw.Close()
	_ = f.Close()
	_ = os.Rename(tmp, m.path)
}

func (m *Metrics) Add(projectID, name string, t time.Time, v float64) {
	m.addSample(projectID, name, t, v, true)
}

func (m *Metrics) addSample(projectID, name string, t time.Time, v float64, replace bool) bool {
	key := metricKey(projectID, name)
	m.mu.Lock()
	defer m.mu.Unlock()
	pts := m.Series[key]
	p := Point{T: t.Unix(), V: v}
	if n := len(pts); n > 0 && pts[n-1].T >= p.T {
		if pts[n-1].T == p.T {
			if !replace {
				return false
			}
			pts[n-1] = p
			m.dirty = true
			return true
		}
		// out-of-order: insert sorted
		idx := sort.Search(n, func(i int) bool { return pts[i].T >= p.T })
		if idx < n && pts[idx].T == p.T {
			if !replace {
				return false
			}
			pts[idx] = p
		} else {
			pts = append(pts, Point{})
			copy(pts[idx+1:], pts[idx:])
			pts[idx] = p
		}
	} else {
		pts = append(pts, p)
	}
	cutoff := time.Now().Add(-metricRetention).Unix()
	start := 0
	for start < len(pts) && pts[start].T < cutoff {
		start++
	}
	if len(pts)-start > metricMaxPoints {
		start = len(pts) - metricMaxPoints
	}
	if start > 0 {
		pts = append([]Point(nil), pts[start:]...)
	}
	m.Series[key] = pts
	m.dirty = true
	return true
}

// Query averages older buckets but keeps the latest sample exact for live charts.
func (m *Metrics) Query(projectID, name string, since time.Time, maxPoints int) []Point {
	src, _ := m.history(projectID, name, since)
	return samplePoints(src, maxPoints)
}

// Keep the immediately preceding reading separate for counter deltas at the left boundary.
func (m *Metrics) history(projectID, name string, since time.Time) ([]Point, Point) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	pts := m.Series[metricKey(projectID, name)]
	idx := sort.Search(len(pts), func(i int) bool { return pts[i].T >= since.Unix() })
	var prev Point
	if idx > 0 {
		prev = pts[idx-1]
	}
	return append([]Point(nil), pts[idx:]...), prev
}

func samplePoints(src []Point, maxPoints int) []Point {
	if maxPoints <= 0 || len(src) <= maxPoints {
		return src
	}
	last := src[len(src)-1]
	if maxPoints == 1 {
		return []Point{last}
	}
	src = src[:len(src)-1]
	span := float64(src[len(src)-1].T-src[0].T) + 1
	bucket := span / float64(maxPoints-1)
	out := make([]Point, 0, maxPoints)
	var sum float64
	var cnt int
	var bStart int64 = src[0].T
	for _, p := range src {
		if float64(p.T-bStart) >= bucket && cnt > 0 {
			out = append(out, Point{T: bStart, V: sum / float64(cnt)})
			sum, cnt = 0, 0
			bStart = p.T
		}
		sum += p.V
		cnt++
	}
	out = append(out, Point{T: bStart, V: sum / float64(cnt)})
	return append(out, last)
}

func (m *Metrics) Last(projectID, name string) (Point, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	pts := m.Series[metricKey(projectID, name)]
	if len(pts) == 0 {
		return Point{}, false
	}
	return pts[len(pts)-1], true
}

// Names lists metric names recorded for a project.
func (m *Metrics) Names(projectID string) []string {
	m.mu.RLock()
	defer m.mu.RUnlock()
	prefix := projectID + "|"
	var out []string
	for k := range m.Series {
		if strings.HasPrefix(k, prefix) {
			out = append(out, strings.TrimPrefix(k, prefix))
		}
	}
	sort.Strings(out)
	return out
}

func (m *Metrics) DeleteProject(projectID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	prefix := projectID + "|"
	for k := range m.Series {
		if strings.HasPrefix(k, prefix) {
			delete(m.Series, k)
			m.dirty = true
		}
	}
}

package app

import (
	"fmt"
	"strconv"
	"strings"
)

type diskUsage struct {
	Device      string   `json:"device"`
	Mount       string   `json:"mount"`
	Total       float64  `json:"totalGb"`
	Used        float64  `json:"usedGb"`
	Pct         float64  `json:"pct"`
	Roles       []string `json:"roles,omitempty"`
	Resources   []string `json:"resources,omitempty"`
	Volumes     []string `json:"volumes,omitempty"`
	Directories []string `json:"directories,omitempty"`
}

// Resolve paths on the host. Only return device names, never Docker
// environment variables, host paths from container configs or file contents.
func (s *Scheduler) storageProbe(c Collector) (string, []string, map[string]string) {
	labels := map[string]string{}
	var names, ids []string
	s.app.Store.Read(func(st *State) {
		for _, res := range st.Resources {
			if res.ServerID == c.Config["serverId"] && contains(res.ProjectIDs, c.ProjectID) && validContainerSelector(res.Container) {
				names = append(names, shellQuote(res.Container))
				ids = append(ids, res.ID)
				labels[res.ID] = res.Name
			}
		}
	})
	if len(ids) == 0 {
		return "", nil, nil
	}
	script := dockerResolver + `
echo "@@volumes"
ph_disk() {
  [ -n "$3" ] && [ -d "$3" ] || return 0
  df -kP -- "$3" 2>/dev/null | awk -v idx="$1" -v role="$2" 'NR==2 { print idx,role,$1 }'
}
ph_disk -1 runtime "$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)"
idx=0
for selector in ` + strings.Join(names, " ") + `; do
  name=$(ph_container "$selector" 2>/dev/null) || { idx=$((idx+1)); continue; }
  docker inspect --type container -f '{{range .Mounts}}{{if .RW}}{{println .Source}}{{end}}{{end}}' "$name" 2>/dev/null | while IFS= read -r src; do
    ph_disk "$idx" volume "$src"
  done
  ph_disk "$idx" compose "$(docker inspect --type container -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$name" 2>/dev/null)"
  idx=$((idx+1))
done
echo "@@end"`
	return script, ids, labels
}

// Aggregate once per filesystem, weighted by capacity. A mount on the host
// is not evidence of project data. Only verified paths get a project label.
func diskStats(sec map[string][]string, ids []string, names map[string]string, vals map[string]float64) []diskUsage {
	rows := []diskUsage{}
	byDevice := map[string]int{}
	var used, total float64
	for _, line := range sec["disk"] {
		f := strings.Fields(line)
		if len(f) < 6 {
			continue
		}
		if _, seen := byDevice[f[0]]; seen {
			continue
		}
		size, e1 := strconv.ParseFloat(f[1], 64)
		taken, e2 := strconv.ParseFloat(f[2], 64)
		if e1 != nil || e2 != nil || size <= 0 || taken < 0 || (size < 512*1024 && !strings.HasPrefix(f[0], "/dev/")) {
			continue
		}
		total += size
		used += taken
		row := diskUsage{Device: f[0], Mount: strings.Join(f[5:], " "), Used: round1(taken / 1048576), Total: round1(size / 1048576), Pct: round1(100 * taken / size)}
		byDevice[row.Device] = len(rows)
		rows = append(rows, row)
		if row.Mount == "/" {
			vals["disk_root_pct"] = row.Pct
		}
		vals["disk_max_pct"] = max(vals["disk_max_pct"], row.Pct)
	}
	if total > 0 {
		vals["disk_pct"] = round1(100 * used / total)
		vals["disk_all_pct"] = vals["disk_pct"]
		vals["disk_total_gb"] = round1(total / 1048576)
		vals["disk_used_gb"] = round1(used / 1048576)
		vals["disk_free_gb"] = round1((total - used) / 1048576)
	}
	for _, line := range sec["volumes"] {
		f := strings.Fields(line)
		if len(f) != 3 {
			continue
		}
		disk, ok := byDevice[f[2]]
		if !ok {
			continue
		}
		row := &rows[disk]
		idx, err := strconv.Atoi(f[0])
		if err != nil {
			continue
		}
		if f[1] == "runtime" {
			if !contains(row.Roles, "runtime") {
				row.Roles = append(row.Roles, "runtime")
			}
			continue
		}
		if idx < 0 || idx >= len(ids) || (f[1] != "volume" && f[1] != "compose") {
			continue
		}
		if !contains(row.Resources, ids[idx]) {
			row.Resources = append(row.Resources, ids[idx])
		}
		if !contains(row.Roles, f[1]) {
			row.Roles = append(row.Roles, f[1])
		}
		labels := &row.Volumes
		if f[1] == "compose" {
			labels = &row.Directories
		}
		if name := names[ids[idx]]; name != "" && !contains(*labels, name) {
			*labels = append(*labels, name)
		}
		if f[1] == "volume" {
			vals["project_disk_max_pct"] = max(vals["project_disk_max_pct"], row.Pct)
		}
	}
	return rows
}

const (
	storageWarnPct = 85
	memoryWarnPct  = 95
)

// Per-device metrics describe placement, not the host's storage health.
func storageSummary(vals map[string]float64) (string, string) {
	status := StatusOK
	if vals["mem_pct"] >= memoryWarnPct || vals["disk_pct"] >= storageWarnPct {
		status = StatusWarn
	}
	msg := fmt.Sprintf("CPU %.1f%% · 内存 %.1f%%", vals["cpu_pct"], vals["mem_pct"])
	if total, ok := vals["disk_pct"]; ok {
		msg += fmt.Sprintf(" · 总存储 %.1f%%", total)
	}
	return status, msg
}

package app

import (
	"regexp"
	"strings"
)

var dockerPattern = regexp.MustCompile(`^[a-zA-Z0-9_.*-]+$`)

func validContainerSelector(name string) bool {
	if name == "" || strings.HasPrefix(name, "-") {
		return false
	}
	return !strings.Contains(name, "*") || (dockerPattern.MatchString(name) && strings.Trim(name, "*") != "")
}

// Resolve on the monitored host on every probe. Docker lists newest first.
// Match the whole name in a shell case, never against files on the host.
// During rolling updates keep the older ready instance until the new one
// is ready. If none are ready, inspect the newest match to report its health.
const dockerResolver = `
ph_container() {
  case "$1" in
    *'*'*) ;;
    *) printf '%s\n' "$1"; return 0 ;;
  esac
  ph_candidates=$(docker ps --filter status=running --format '{{.Names}}') || return 1
  ph_first=
  for ph_name in $ph_candidates; do
    case "$ph_name" in
      $1)
        ph_health=$(docker inspect --type container -f '{{if .State.Running}}{{if .State.Health}}{{.State.Health.Status}}{{else}}ready{{end}}{{end}}' "$ph_name" 2>/dev/null) || continue
        case "$ph_health" in
          healthy|ready) printf '%s\n' "$ph_name"; return 0 ;;
          starting|unhealthy) [ -n "$ph_first" ] || ph_first=$ph_name ;;
        esac ;;
    esac
  done
  if [ -n "$ph_first" ]; then printf '%s\n' "$ph_first"; return 0; fi
  printf '没有匹配的运行中容器: %s\n' "$1" >&2
  return 1
}
`

func dockerProbeScript(name string) string {
	prefix, target := "", shellQuote(name)
	if strings.Contains(name, "*") {
		prefix = dockerResolver + "matched=$(ph_container " + target + ") || exit 1\n"
		target = `"$matched"`
	}
	return prefix + "docker inspect --type container -f '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{.State.StartedAt}}|{{.Name}}' " + target +
		" && docker stats --no-stream --format '{{json .}}' " + target
}

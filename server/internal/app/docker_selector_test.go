package app

import (
	"os/exec"
	"strings"
	"testing"
)

func TestContainerSelector(t *testing.T) {
	for _, pattern := range []string{"", "*", "***", "-bad*", "api*;echo", "bad *", "a*?", "a[*]"} {
		if validContainerSelector(pattern) {
			t.Errorf("accepted %q", pattern)
		}
	}
	if strings.Contains(dockerProbeScript("db-1"), "docker ps") {
		t.Fatal("exact names should not enumerate containers")
	}
}

func TestRollingDockerProbe(t *testing.T) {
	shell, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("POSIX shell unavailable")
	}
	const fake = `
docker() {
  case "$1" in
    ps) printf '%s\n' other-api-bg-new api-bg-new api-bg-old worker-bg-new ;;
    inspect)
      case "$6" in
        api-bg-new) echo "$NEW" ;;
        api-bg-old) echo "$OLD" ;;
        *) echo ready ;;
      esac ;;
    stats) echo "stats:$5" ;;
  esac
}
`
	for _, tc := range []struct{ pattern, newest, old, want string }{
		{"api-bg-*", "healthy", "healthy", "api-bg-new"},
		{"api-bg-*", "ready", "ready", "api-bg-new"},
		{"api-bg-*", "starting", "healthy", "api-bg-old"},
		{"api-bg-*", "unhealthy", "ready", "api-bg-old"},
		{"api-bg-*", "unhealthy", "unhealthy", "api-bg-new"},
		{"worker-*-new", "healthy", "healthy", "worker-bg-new"},
		{"db-1", "", "", "db-1"},
		{"api-none-*", "healthy", "healthy", ""},
	} {
		cmd := exec.Command(shell, "-c", fake+"\nNEW="+tc.newest+"\nOLD="+tc.old+"\n"+dockerProbeScript(tc.pattern))
		out, err := cmd.CombinedOutput()
		if tc.want == "" {
			if err == nil || strings.Contains(string(out), "stats:") {
				t.Fatalf("missing container: %s, %v", out, err)
			}
		} else if err != nil || !strings.HasSuffix(strings.TrimSpace(string(out)), "stats:"+tc.want) {
			t.Errorf("%+v: %s %v", tc, out, err)
		}
	}
}

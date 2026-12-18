package app

import (
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestUpdateAPI(t *testing.T) {
	a, _ := testAgent(t)
	a.Version = "0.1.0-202612170826"
	if !newerRelease("0.1.0-202612170842", a.Version) || !newerRelease("0.10.0-202612170800", "0.9.0-202612170900") {
		t.Fatal("version comparison")
	}
	for _, version := range []string{"0.1.0-202612170800", a.Version, "https://invalid.test", "bad"} {
		r := httptest.NewRequest("POST", "/api/update", strings.NewReader(`{"version":"`+version+`"}`))
		r.Header.Set("Authorization", "Bearer "+a.Store.Token())
		w := httptest.NewRecorder()
		a.Handler().ServeHTTP(w, r)
		if w.Code != 400 {
			t.Fatalf("invalid version %q accepted", version)
		}
	}
	r := httptest.NewRequest("POST", "/api/update", nil)
	w := httptest.NewRecorder()
	a.Handler().ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatal("unauthorized update")
	}
}
func TestUpgradeScript(t *testing.T) {
	bash := "/bin/bash"
	if runtime.GOOS == "windows" {
		bash = filepath.Join(os.Getenv("ProgramFiles"), "Git", "bin", "bash.exe")
	}
	if _, err := os.Stat(bash); err != nil {
		t.Skip("Bash unavailable")
	}
	for _, mode := range []string{"success", "resume", "hash", "rollback", "older", "current", "race"} {
		t.Run(mode, func(t *testing.T) {
			dir := t.TempDir()
			write := func(name, body string) {
				if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0755); err != nil {
					t.Fatal(err)
				}
			}
			script := strings.NewReplacer("PATH=/usr/sbin:/usr/bin:/sbin:/bin", "PATH=\"$PWD:/usr/bin:/bin\"", "bin=/usr/local/bin/pilothouse", "bin=./pilothouse", "run=/run/pilothouse-upgrade", "run=./run", "/proc/$pid/exe", "./pilothouse", "sleep 2", ":").Replace(upgradeScript)
			write("upgrade.sh", script)
			old := "0.1.0-202612170826"
			next := "0.1.0-202612170842"
			if mode == "older" {
				next = "0.1.0-202612170820"
			}
			if mode == "current" {
				next = old
			}
			write("pilothouse", "#!/bin/bash\necho pilothouse "+old+"\n")
			write("newfile", "#!/bin/bash\necho pilothouse "+next+"\n")
			write("id", "#!/bin/bash\necho 0\n")
			write("flock", "#!/bin/bash\nexit 0\n")
			write("uname", "#!/bin/bash\necho x86_64\n")
			write("systemctl", `#!/bin/bash
case "$1" in
  show) echo MainPID=3 ;;
  restart) echo restart >> calls
  if [[ $MODE == rollback ]] && grep -q 0842 pilothouse; then exit 1; fi ;;
esac
exit 0
`)
			write("curl", `#!/bin/bash
case "$*" in
 *VERSION*) echo "$NEXT" ;;
 *SHA256SUMS*) sha256sum newfile | awk '{print $1 "  pilothouse-linux-amd64"}' ;;
 *) if [[ $MODE == hash ]]; then
      echo broken > "${!#}"
    elif [[ $MODE == resume ]]; then
      if [[ ! -f interrupted ]]; then
        head -c 9 newfile > "${!#}"
        touch interrupted
        exit 18
      fi
      [[ "$*" == *"--continue-at -"* && $(wc -c < "${!#}") == 9 ]] || exit 22
      tail -c +10 newfile >> "${!#}"
    else
      cp newfile "${!#}"
    fi ;;
esac
`)
			args := []string{"--noprofile", "--norc", "-x", "./upgrade.sh"}
			if mode == "race" {
				args = append(args, "0.1.0-202612170833")
			}
			cmd := exec.Command(bash, args...)
			cmd.Dir = dir
			cmd.Env = append(os.Environ(), "BASH_ENV=", "MODE="+mode, "NEXT="+next, "PILOTHOUSE_RELEASE_SOURCE=github")
			out, err := cmd.CombinedOutput()
			data, _ := os.ReadFile(filepath.Join(dir, "pilothouse"))
			calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
			status, _ := os.ReadFile(filepath.Join(dir, "run", "status"))
			want, phase, n := old, "failed", 0
			if mode == "success" || mode == "resume" {
				want, phase, n = next, "done", 1
			}
			if mode == "current" {
				phase = "done"
			}
			if mode == "rollback" {
				phase, n = "rolled_back", 2
			}
			if (err == nil) != (phase == "done") || !strings.Contains(string(data), want) || !strings.HasPrefix(string(status), phase+"\t") || strings.Count(string(calls), "restart") != n {
				t.Fatalf("upgrade: %v, %s %s %s", err, out[max(0, len(out)-1100):], data, status)
			}
		})
	}
}

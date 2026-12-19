package app

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Use an isolated HOME and local package-manager fixtures. No real packages or
// user configuration are touched. The normal npm prefix is deliberately off PATH.
func TestInstallAgent(t *testing.T) {
	bash := "/bin/bash"
	if runtime.GOOS == "windows" {
		bash = filepath.Join(os.Getenv("ProgramFiles"), "Git", "bin", "bash.exe")
	}
	if _, err := os.Stat(bash); err != nil {
		t.Skip("Bash not installed")
	}
	for _, tc := range []struct {
		mode, want string
		ok         bool
	}{
		{"success", "oh-my-pi 19.7.0", true},
		{"missing", "找不到", false},
		{"old", "需要 Bun", false},
		{"broken", "启动失败", false},
		{"native", "自动补装 @oh-my-pi/pi-natives-linux-x64@19.8.4", true},
		{"fallback", "改用 npm 官方源", true},
		{"incomplete", "改用 npm 官方源", true},
		{"unsupported", "原生模块补装失败", false},
		{"stillbroken", "原生模块补装失败", false},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			dir := t.TempDir()
			// Keep any host Bun or npm installation out of the lookup.
			script := strings.NewReplacer("/usr/local/bin", "$HOME/mock", "/usr/bin/bun", "$HOME/mock/bun").Replace(ompInstallScript)
			write := func(name, contents string) {
				t.Helper()
				if err := os.WriteFile(filepath.Join(dir, name), []byte(contents), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			if err := os.Mkdir(filepath.Join(dir, "mock"), 0o755); err != nil {
				t.Fatal(err)
			}
			write("install-agent.sh", script)
			write("mock/jq", "#!/bin/bash\nexit 0\n")
			write("mock/npm", `#!/bin/bash
set -eu
[[ "$*" == *"--prefix $HOME/.bun"* && "$*" == *"--bin-links=true"* ]]
[[ "$NPM_CONFIG_REGISTRY" == https://registry.npmmirror.com ]]
echo installed >> calls
if [[ "$MODE" != missing ]]; then cp bun-fixture "$HOME/.bun/bin/bun"; chmod +x "$HOME/.bun/bin/bun"; fi
`)
			write("bun-fixture", `#!/bin/bash
set -eu
if [[ "$1" == --version ]]; then
  if [[ "$MODE" == old ]]; then echo 1.4.3; else echo 1.4.5; fi
  exit 0
fi
package=@oh-my-pi/pi-natives-linux-x64@19.8.4
case "$*" in
  "-e "*)
    [[ $MODE != unsupported && $OMP_ENTRY == "$BUN_INSTALL_BIN/omp" ]] || exit 1
    echo "$package"
    exit 0 ;;
  "install -g $package")
    [[ $BUN_CONFIG_REGISTRY == https://registry.npmmirror.com && $MODE != fallback ]] || exit 1
    if [[ $MODE == native ]]; then touch repaired; fi
    exit 0 ;;
  "install -g --no-cache --registry https://registry.npmjs.org $package")
    [[ $BUN_CONFIG_REGISTRY == https://registry.npmjs.org && $NPM_CONFIG_REGISTRY == "$BUN_CONFIG_REGISTRY" ]]
    if [[ $MODE != stillbroken ]]; then touch repaired; fi
    exit 0 ;;
esac
[[ "$*" == "install -g @oh-my-pi/pi-coding-agent" ]]
[[ "$BUN_CONFIG_REGISTRY" == "https://registry.npmmirror.com" ]]
cp omp-fixture "$BUN_INSTALL_BIN/omp"
chmod +x "$BUN_INSTALL_BIN/omp"
`)
			write("omp-fixture", `#!/bin/bash
set -eu
[[ "$MODE" != broken && "$1" == --version ]]
[[ "$(bun --version)" == 1.4.5 ]]
if [[ $MODE != success && ! -f repaired ]]; then
  echo "error: Failed to load pi_natives native addon for linux-x64." >&2
  exit 1
fi
echo 19.7.0
`)
			run := func() (string, error) {
				cmd := exec.Command(bash, "--noprofile", "--norc", "-c", `export HOME="$PWD" PATH="$PWD/mock:/usr/bin:/bin" NPM_CONFIG_PREFIX="$PWD/other"
exec /bin/bash ./install-agent.sh --mirror`)
				cmd.Dir = dir
				cmd.Env = append(os.Environ(), "MODE="+tc.mode, "BASH_ENV=")
				out, err := cmd.CombinedOutput()
				return string(out), err
			}
			out, err := run()
			if (err == nil) != tc.ok || !strings.Contains(out, tc.want) || strings.Contains(out, "==> 完成") != tc.ok {
				t.Fatalf("unexpected installer result %v: %s", err, out)
			}
			if tc.ok {
				if out, err := run(); err != nil || strings.Contains(out, "自动补装") {
					t.Fatalf("retry: %v %s", err, out)
				}
				calls, err := os.ReadFile(filepath.Join(dir, "calls"))
				if err != nil || strings.Count(string(calls), "installed") != 1 {
					t.Fatal("working Bun should be reused")
				}
			}
		})
	}
}

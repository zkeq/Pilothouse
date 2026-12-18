package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"pilothouse/internal/app"
)

func TestCommandHelp(t *testing.T) {
	for name := range helpTopics {
		for _, args := range [][]string{{name, "--help"}, {"help", name}, {name, "-h"}} {
			out, ok := commandHelp(args)
			if !ok || !strings.Contains(out, "pilothouse "+name) {
				t.Errorf("%v: %q", args, out)
			}
		}
	}
	for _, args := range [][]string{{"--help"}, {"uninstall", "--purge", "--yes", "--help"}, {"token", "rotate", "--help"}} {
		if _, ok := commandHelp(args); !ok {
			t.Fatalf("not intercepted: %v", args)
		}
	}
	if _, ok := commandHelp([]string{"uninstall", "--purge"}); ok {
		t.Fatal("unexpected help")
	}
}

func TestUninstall(t *testing.T) {
	for _, name := range []string{"retain", "purge", "cancel", "stop failure", "wrong unit", "wrong data", "no unit", "bad state"} {
		t.Run(name, func(t *testing.T) {
			base := t.TempDir()
			dir := filepath.Join(base, "custom data")
			if _, err := app.OpenStore(dir); err != nil {
				t.Fatal(err)
			}
			var calls []string
			r := removal{bin: filepath.Join(base, "pilothouse"), unit: filepath.Join(base, "pilothouse.service"), purge: name != "retain", systemctl: func(args ...string) error {
				calls = append(calls, strings.Join(args, " "))
				if name == "stop failure" {
					return errors.New("failed")
				}
				return nil
			}}
			put := func(file, content string) {
				t.Helper()
				if err := os.WriteFile(file, []byte(content), 0600); err != nil {
					t.Fatal(err)
				}
			}
			checkFile := func(file string, want bool) {
				t.Helper()
				_, err := os.Stat(file)
				if (want && err != nil) || (!want && !errors.Is(err, os.ErrNotExist)) {
					t.Fatalf("file %s want present %t: %v", file, want, err)
				}
			}
			put(r.bin, "binary")
			put(r.bin+".previous", "previous")
			put(filepath.Join(dir, "keep.txt"), "unrelated")
			if err := os.Mkdir(filepath.Join(dir, "agent"), 0700); err != nil {
				t.Fatal(err)
			}
			put(filepath.Join(dir, "agent", "workspace"), "test")
			if name == "no unit" {
				r.data = dir
			} else {
				put(r.unit, "ExecStart="+r.bin+" serve --data "+dir+" --listen :1234\nWorkingDirectory="+dir+"\n")
			}
			if name == "wrong unit" {
				put(r.unit, "ExecStart=unrelated\n")
			}
			if name == "wrong data" {
				r.data = base
			}
			if name == "bad state" {
				put(filepath.Join(dir, "state.json"), "{}")
			}
			answer := "y\n"
			if name == "cancel" {
				answer = "\n"
			}
			err := r.run(strings.NewReader(answer), io.Discard)
			success := name == "retain" || name == "purge" || name == "no unit"
			if (err == nil) != success {
				t.Fatalf("success=%t, got %v", success, err)
			}
			checkFile(r.bin, !success)
			checkFile(r.bin+".previous", !success)
			checkFile(r.unit, !success)
			checkFile(filepath.Join(dir, "state.json"), !success || !r.purge)
			checkFile(filepath.Join(dir, "agent", "workspace"), !success || !r.purge)
			checkFile(filepath.Join(dir, "keep.txt"), true)
			want := ""
			if name == "stop failure" {
				want = "disable --now pilothouse.service"
			} else if success && name != "no unit" {
				want = "disable --now pilothouse.service,daemon-reload"
			}
			if strings.Join(calls, ",") != want {
				t.Fatalf("unexpected systemctl calls: %v", calls)
			}
		})
	}
}

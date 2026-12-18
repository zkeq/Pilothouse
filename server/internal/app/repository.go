package app

import (
	"context"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"
)

func validGitDir(s string) bool {
	return strings.HasPrefix(s, "/") && s != "/" && len(s) <= 1024 && path.Clean(s) == s && !strings.ContainsAny(s, "\r\n\x00")
}

var sourceExt = regexp.MustCompile(`(?i)\.(go|rs|py|java|kt|cs|cpp|c|h|ts|tsx|js|jsx|mjs|cjs|vue|svelte|php|rb|swift|dart|scala|lua|ex|sql|sh|css|html|md|proto)$`)
var secretFile = regexp.MustCompile(`(?i)(^|/)(\.|.*(secret|password|credential|private[_-]?key))`)
var sourceSecrets = regexp.MustCompile(`(?im)^.*(api[_-]?key|token|secret|password|passwd|authorization|private.key|://[^/\s]+:[^/\s]+@|AKID[A-Za-z0-9]{12}).*$`)
var privateKeyBlock = regexp.MustCompile(`(?s)-----BEGIN [^-]*PRIVATE KEY-----.*?(?:-----END [^-]*PRIVATE KEY-----|$)`)

func sourceCommand(repo Repository, q deliveryRequest) (string, error) {
	if !validGitDir(repo.Directory) {
		return "", badRequest("请先关联服务器上的 Git 仓库根目录")
	}
	rev := orDefault(q.Revision, "HEAD")
	if rev != "HEAD" && !gitSHA.MatchString(rev) || q.Base != "" && !gitSHA.MatchString(q.Base) {
		return "", badRequest("版本仅支持 HEAD 或提交 SHA")
	}
	if q.Files != "" && (len(q.Files) > 256 || q.File != "" || q.Base != "") {
		return "", badRequest("文件查找不能和源码路径或对比基准同时使用")
	}
	f := q.File
	if f != "" && (len(f) > 500 || path.Clean(f) != f || strings.HasPrefix(f, "/") || strings.ContainsAny(f, "\x00\n\r:\\") || !sourceExt.MatchString(f) || secretFile.MatchString(f)) {
		return "", badRequest("请使用仓库内普通源码文件的相对路径")
	}
	// Do not execute project hooks, network transports, diff drivers, text
	// conversions, submodule commands, or read through worktree symlinks.
	git := "git --no-pager --literal-pathspecs -c core.hooksPath=/dev/null -c core.fsmonitor=false -c log.showSignature=false -c protocol.allow=never "
	cmd := "set -eu; export GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_NO_REPLACE_OBJECTS=1 GIT_NO_LAZY_FETCH=1; cd " + shellQuote(repo.Directory) + "; test -e .git; " + git + "rev-parse --verify HEAD^{commit}; "
	cmd += git + "rev-parse --verify " + rev + "^{commit}; "
	cmd += git + "symbolic-ref --quiet --short HEAD || echo ''; "
	if q.headOnly {
		return cmd, nil
	}
	if q.Files != "" {
		return cmd + git + "-c core.quotePath=false ls-tree --name-only -r " + rev + " --", nil
	}
	if q.Base != "" {
		cmd += git + "rev-parse --verify " + q.Base + "^{commit} >/dev/null; " + git + "diff --no-ext-diff --no-textconv --no-color --ignore-submodules=all "
		if f == "" {
			cmd += "--name-status "
		}
		cmd += q.Base + " " + rev + " --"
		if f != "" {
			cmd += " " + shellQuote(f)
		}
	} else if f != "" {
		cmd += git + "cat-file blob " + shellQuote(rev+":"+f)
	} else {
		cmd += git + "log --no-color --no-decorate --no-notes --format='%h %cI %s' -12 " + rev + " --; " + git + "diff-tree --no-commit-id --name-status --root -r " + rev + " --"
	}
	return cmd, nil
}

type revisionView struct {
	Head     string `json:"head"`
	Revision string `json:"revision"`
	Text     string `json:"text"`
}

func (a *App) inspectRepo(ctx context.Context, pid string, q deliveryRequest) (revisionView, error) {
	var repo Repository
	a.Store.Read(func(s *State) {
		for _, r := range s.Delivery[pid].Repos {
			if r.ID == q.ID {
				repo = r
				break
			}
		}
	})
	var v revisionView
	if repo.ID == "" {
		return v, notFound("仓库未关联")
	}
	cmd, err := sourceCommand(repo, q)
	if err != nil {
		return v, err
	}
	sv, ok := a.serverCopy(repo.ServerID)
	if !ok || sv.ID != repo.ServerID {
		return v, notFound("仓库所在服务器不存在")
	}
	res, err := a.SSH.Run(ctx, sv, cmd, 15*time.Second)
	lines := strings.SplitN(res.Stdout, "\n", 4)
	if err != nil || res.ExitCode != 0 || len(lines) != 4 || !gitSHA.MatchString(lines[0]) || !gitSHA.MatchString(lines[1]) {
		return v, badRequest("无法读取该版本，请检查服务器连接、Git 目录、提交和文件路径")
	}
	v.Head = lines[0]
	v.Revision = lines[1]
	if q.headOnly {
		a.observeHead(pid, repo, v.Head, lines[2], "")
		return v, nil
	}
	if q.Files != "" {
		match := strings.ToLower(strings.TrimSpace(q.Files))
		var paths []string
		for _, f := range strings.Split(lines[3], "\n") {
			if sourceExt.MatchString(f) && !secretFile.MatchString(f) && (match == "*" || strings.Contains(strings.ToLower(f), match)) {
				paths = append(paths, f)
			}
		}
		v.Text = truncate(a.redactExternal(strings.Join(paths, "\n")), 16000)
		if v.Text == "" {
			v.Text = "未找到匹配的源码文件"
		}
		return v, nil
	}
	body := privateKeyBlock.ReplaceAllString(lines[3], "[已隐藏私钥]")
	body = sourceSecrets.ReplaceAllString(body, "[已隐藏敏感行]")
	if q.File != "" && q.Base == "" {
		rows := strings.Split(body, "\n")
		start := max(q.Line, 1) - 1
		if start >= len(rows) {
			return v, badRequest("起始行超出文件范围")
		}
		var out strings.Builder
		for i := start; i < min(start+160, len(rows)); i++ {
			fmt.Fprintf(&out, "%d  %s\n", i+1, rows[i])
		}
		body = out.String()
	}
	v.Text = truncate(a.redactExternal(body), 16000)
	if q.File == "" && q.Base == "" && q.Revision == "" {
		a.observeHead(pid, repo, v.Head, lines[2], "")
	}
	return v, nil
}
func (a *App) observeHead(pid string, repo Repository, head, branch, msg string) {
	_ = a.Store.Write(func(s *State) error {
		d := s.Delivery[pid]
		i := slices.IndexFunc(d.Repos, func(x Repository) bool { return x.ID == repo.ID })
		if i < 0 || d.Repos[i] != repo {
			return nil
		}
		r := &d.Repos[i]
		now := time.Now().UTC()
		r.CheckedAt = &now
		r.Error = msg
		if head != "" {
			r.HeadBranch = truncate(branch, 200)
		}
		if head != "" && head != r.Head {
			r.Head = head
			d.record(Deployment{ID: NewID("dep"), RepoID: r.ID, Name: r.Name, SHA: head, Status: "observed", Source: "git", At: now})
		}
		s.Delivery[pid] = d
		return nil
	})
}
func (a *App) watchRepos() {
	tick := time.NewTicker(5 * time.Minute)
	defer tick.Stop()
	for {
		select {
		case <-a.stop:
			return
		case <-tick.C:
		}
		todo := map[string][]Repository{}
		a.Store.Read(func(s *State) {
			for pid, d := range s.Delivery {
				for _, r := range d.Repos {
					if r.Watch && r.Directory != "" {
						todo[pid] = append(todo[pid], r)
					}
				}
			}
		})
		for pid, list := range todo {
			for _, r := range list {
				select {
				case <-a.stop:
					return
				default:
				}
				if _, err := a.inspectRepo(context.Background(), pid, deliveryRequest{ID: r.ID, headOnly: true}); err != nil {
					a.observeHead(pid, r, "", "", "读取失败，请检查连接和目录")
				}
			}
		}
	}
}

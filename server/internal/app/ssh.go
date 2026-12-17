package app

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net"
	"os/exec"
	"strconv"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// ExecResult is the outcome of a shell command, local or remote.
type ExecResult struct {
	Stdout   string `json:"stdout"`
	Stderr   string `json:"stderr"`
	ExitCode int    `json:"exitCode"`
	Duration int64  `json:"durationMs"`
}

// SSHPool keeps one client per server and reconnects on failure.
type SSHPool struct {
	mu      sync.Mutex
	store   *Store
	clients map[string]*pooledClient
}

type pooledClient struct {
	client *ssh.Client
	sig    string
}

func NewSSHPool(s *Store) *SSHPool {
	return &SSHPool{store: s, clients: map[string]*pooledClient{}}
}

func serverSig(sv *Server) string {
	return fmt.Sprintf("%s|%d|%s|%s|%d|%d", sv.Host, sv.Port, sv.User, sv.AuthType, len(sv.Password), len(sv.PrivateKey))
}

func (p *SSHPool) dial(sv Server) (*ssh.Client, error) {
	var auths []ssh.AuthMethod
	if sv.PrivateKey != "" {
		var signer ssh.Signer
		var err error
		if sv.Password != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(sv.PrivateKey), []byte(sv.Password))
			if err != nil {
				signer, err = ssh.ParsePrivateKey([]byte(sv.PrivateKey))
			}
		} else {
			signer, err = ssh.ParsePrivateKey([]byte(sv.PrivateKey))
		}
		if err != nil {
			return nil, fmt.Errorf("私钥无法解析: %w", err)
		}
		auths = append(auths, ssh.PublicKeys(signer))
	}
	if sv.Password != "" {
		pw := sv.Password
		auths = append(auths, ssh.Password(pw))
		auths = append(auths, ssh.KeyboardInteractive(func(user, instruction string, questions []string, echos []bool) ([]string, error) {
			ans := make([]string, len(questions))
			for i := range ans {
				ans[i] = pw
			}
			return ans, nil
		}))
	}
	if len(auths) == 0 {
		return nil, errors.New("服务器没有配置密码或私钥")
	}
	known := ""
	if sv.Facts != nil {
		known = sv.Facts["hostKey"]
	}
	serverID := sv.ID
	cfg := &ssh.ClientConfig{
		User:    sv.User,
		Auth:    auths,
		Timeout: 12 * time.Second,
		HostKeyCallback: func(hostname string, remote net.Addr, key ssh.PublicKey) error {
			fp := ssh.FingerprintSHA256(key)
			if known != "" && known != fp {
				return fmt.Errorf("主机密钥变化 (之前 %s, 现在 %s)；如确认服务器已重装，请在服务器详情中重置主机密钥", known, fp)
			}
			if known == "" {
				_ = p.store.Write(func(st *State) error {
					if s := findServer(st, serverID); s != nil {
						if s.Facts == nil {
							s.Facts = map[string]string{}
						}
						s.Facts["hostKey"] = fp
					}
					return nil
				})
			}
			return nil
		},
	}
	port := sv.Port
	if port == 0 {
		port = 22
	}
	return ssh.Dial("tcp", net.JoinHostPort(sv.Host, strconv.Itoa(port)), cfg)
}

func (p *SSHPool) client(sv Server) (*ssh.Client, error) {
	sig := serverSig(&sv)
	p.mu.Lock()
	pc := p.clients[sv.ID]
	p.mu.Unlock()
	if pc != nil && pc.sig == sig {
		// probe the connection cheaply
		if _, _, err := pc.client.SendRequest("keepalive@openssh.com", true, nil); err == nil {
			return pc.client, nil
		}
		_ = pc.client.Close()
	}
	c, err := p.dial(sv)
	if err != nil {
		return nil, err
	}
	p.mu.Lock()
	p.clients[sv.ID] = &pooledClient{client: c, sig: sig}
	p.mu.Unlock()
	return c, nil
}

func (p *SSHPool) Drop(serverID string) {
	p.mu.Lock()
	if pc := p.clients[serverID]; pc != nil {
		_ = pc.client.Close()
		delete(p.clients, serverID)
	}
	p.mu.Unlock()
}

// Run executes cmd on the server ("local" servers run on this host).
func (p *SSHPool) Run(ctx context.Context, sv Server, cmd string, timeout time.Duration) (ExecResult, error) {
	if sv.AuthType == "local" {
		return RunLocal(ctx, cmd, timeout, nil)
	}
	start := time.Now()
	c, err := p.client(sv)
	if err != nil {
		return ExecResult{}, err
	}
	sess, err := c.NewSession()
	if err != nil {
		p.Drop(sv.ID)
		c, err = p.client(sv)
		if err != nil {
			return ExecResult{}, err
		}
		if sess, err = c.NewSession(); err != nil {
			return ExecResult{}, err
		}
	}
	defer sess.Close()
	var stdout, stderr limitedBuffer
	stdout.max, stderr.max = 512*1024, 128*1024
	sess.Stdout = &stdout
	sess.Stderr = &stderr
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	done := make(chan error, 1)
	go func() { done <- sess.Run(cmd) }()
	var runErr error
	select {
	case runErr = <-done:
	case <-time.After(timeout):
		_ = sess.Signal(ssh.SIGKILL)
		_ = sess.Close()
		return ExecResult{Stdout: stdout.String(), Stderr: stderr.String(), ExitCode: -1, Duration: time.Since(start).Milliseconds()}, fmt.Errorf("命令超时 (%s)", timeout)
	case <-ctx.Done():
		_ = sess.Signal(ssh.SIGKILL)
		_ = sess.Close()
		return ExecResult{Stdout: stdout.String(), Stderr: stderr.String(), ExitCode: -1}, ctx.Err()
	}
	res := ExecResult{Stdout: stdout.String(), Stderr: stderr.String(), Duration: time.Since(start).Milliseconds()}
	if runErr != nil {
		var ee *ssh.ExitError
		if errors.As(runErr, &ee) {
			res.ExitCode = ee.ExitStatus()
			return res, nil
		}
		res.ExitCode = -1
		return res, runErr
	}
	return res, nil
}

// RunLocal runs a shell command on this host.
func RunLocal(ctx context.Context, cmd string, timeout time.Duration, env []string) (ExecResult, error) {
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	start := time.Now()
	c := exec.CommandContext(cctx, "/bin/sh", "-c", cmd)
	c.Env = append(agentEnv(), env...)
	var stdout, stderr limitedBuffer
	stdout.max, stderr.max = 512*1024, 128*1024
	c.Stdout = &stdout
	c.Stderr = &stderr
	err := c.Run()
	res := ExecResult{Stdout: stdout.String(), Stderr: stderr.String(), Duration: time.Since(start).Milliseconds()}
	if cctx.Err() == context.DeadlineExceeded {
		res.ExitCode = -1
		return res, fmt.Errorf("命令超时 (%s)", timeout)
	}
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			res.ExitCode = ee.ExitCode()
			return res, nil
		}
		res.ExitCode = -1
		return res, err
	}
	return res, nil
}

type limitedBuffer struct {
	bytes.Buffer
	max       int
	truncated bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.max > 0 && b.Len()+len(p) > b.max {
		room := b.max - b.Len()
		if room > 0 {
			b.Buffer.Write(p[:room])
		}
		b.truncated = true
		return len(p), nil
	}
	return b.Buffer.Write(p)
}

func (b *limitedBuffer) String() string {
	s := b.Buffer.String()
	if b.truncated {
		s += "\n…(输出过长已截断)"
	}
	return s
}

package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/crypto/acme/autocert"

	"pilothouse/internal/app"
)

var version = "dev"

const usage = `Pilothouse — 自部署 AI 运维与项目监控服务端

用法:
  pilothouse setup [flags]       初始化：生成密钥、安装 oh-my-pi、注册 systemd 服务并启动
  pilothouse serve [flags]       前台运行服务
  pilothouse info                生成一次性直达链接，打印地址、密钥与连接码
  pilothouse token rotate        重新生成连接密钥
  pilothouse install-agent       安装 / 更新 oh-my-pi (omp)
  pilothouse upgrade             更新服务端并重启，保留配置与数据
  pilothouse uninstall [flags]   卸载服务端，默认保留配置与数据
  pilothouse version
  pilothouse help [命令]         查看帮助，也可用 pilothouse <命令> --help

通用 flags:
  --data DIR          数据目录（默认 root: /var/lib/pilothouse，其他: ~/.pilothouse）
  --listen ADDR       指定监听地址（默认在 6000–7999 内随机选择可用端口，自动签证书时为 :443）
  --sslip             用 <公网IP>.sslip.io 自动申请 Let's Encrypt 证书（需开放 80/443）
  --domain NAME       用自己的域名自动申请证书（需开放 80/443）
  --tls-cert/--tls-key  使用现有证书
  --mirror            安装依赖时使用国内镜像
  --no-agent          setup 时跳过安装 oh-my-pi
  --no-service        setup 时不注册 systemd 服务
`

type opts struct {
	data, listen, domain, cert, key string
	sslip, mirror, noAgent, noSvc   bool
}

func parse(args []string) (opts, []string) {
	fs := flag.NewFlagSet("pilothouse", flag.ExitOnError)
	var o opts
	fs.StringVar(&o.data, "data", app.DefaultDataDir(), "data dir")
	fs.StringVar(&o.listen, "listen", "", "listen address")
	fs.StringVar(&o.domain, "domain", "", "TLS domain")
	fs.StringVar(&o.cert, "tls-cert", "", "TLS cert file")
	fs.StringVar(&o.key, "tls-key", "", "TLS key file")
	fs.BoolVar(&o.sslip, "sslip", false, "use sslip.io domain")
	fs.BoolVar(&o.mirror, "mirror", false, "use China mirrors")
	fs.BoolVar(&o.noAgent, "no-agent", false, "skip agent install")
	fs.BoolVar(&o.noSvc, "no-service", false, "skip systemd")
	fs.Usage = func() { fmt.Fprint(os.Stderr, usage) }
	_ = fs.Parse(args)
	return o, fs.Args()
}

func (o opts) tlsEnabled() bool { return o.sslip || o.domain != "" || o.cert != "" }

func (o opts) serveArgs() []string {
	args := []string{"--data", o.data}
	if o.listen != "" {
		args = append(args, "--listen", o.listen)
	}
	if o.sslip {
		args = append(args, "--sslip")
	}
	if o.domain != "" {
		args = append(args, "--domain", o.domain)
	}
	if o.cert != "" {
		args = append(args, "--tls-cert", o.cert, "--tls-key", o.key)
	}
	return args
}

func main() {
	log.SetPrefix("pilothouse ")
	if help, ok := commandHelp(os.Args[1:]); ok {
		fmt.Print(help)
		return
	}
	if len(os.Args) < 2 {
		serve(parse(nil))
		return
	}
	cmd := os.Args[1]
	switch cmd {
	case "serve":
		o, _ := parse(os.Args[2:])
		serve(o, nil)
	case "setup":
		o, _ := parse(os.Args[2:])
		setup(o)
	case "info":
		o, _ := parse(os.Args[2:])
		info(o)
	case "token":
		o, rest := parse(os.Args[2:])
		if len(rest) == 0 || rest[0] != "rotate" {
			fmt.Fprint(os.Stderr, usage)
			os.Exit(2)
		}
		st, err := app.OpenStore(o.data)
		check(err)
		tok := st.ResetToken()
		st.Flush()
		fmt.Println("新密钥：", tok)
		fmt.Println("如服务正在运行，请执行 systemctl restart pilothouse")
	case "upgrade":
		target := ""
		if len(os.Args) > 2 {
			target = os.Args[2]
		}
		check(app.Upgrade(target))
	case "uninstall":
		check(uninstall(os.Args[2:]))
	case "install-agent":
		o, _ := parse(os.Args[2:])
		check(app.InstallOmp(context.Background(), o.mirror, os.Stdout))
	case "version", "--version", "-v":
		fmt.Println("pilothouse", version)
	default:
		if strings.HasPrefix(cmd, "-") {
			o, _ := parse(os.Args[1:])
			serve(o, nil)
			return
		}
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, "错误:", err)
		os.Exit(1)
	}
}

func setup(o opts) {
	fmt.Println("==> 数据目录", o.data)
	st, err := app.OpenStore(o.data)
	check(err)
	if !o.noAgent {
		fmt.Println("==> 安装 oh-my-pi 编程 Agent")
		if err := app.InstallOmp(context.Background(), o.mirror, os.Stdout); err != nil {
			fmt.Println("！oh-my-pi 安装失败：", err)
			fmt.Println("  可稍后在网页端「设置 → Agent 引擎」中重试；在此之前将使用内置引擎。")
		}
	}
	ln, err := o.bind(st)
	check(err)
	_, err = o.recordListener(st, ln, true)
	_ = ln.Close()
	check(err)
	started := false
	if !o.noSvc && os.Geteuid() == 0 {
		fmt.Println("==> 注册 systemd 服务 pilothouse")
		if err := app.InstallService(o.serveArgs(), o.data); err != nil {
			fmt.Println("！服务启动失败：", err)
		} else {
			started = true
			// Read the final address after systemd received READY=1.
			st, err = app.OpenStore(o.data)
			check(err)
		}
	}
	if !started {
		fmt.Println("==> 服务未启动，手动运行：pilothouse serve", strings.Join(o.serveArgs(), " "))
	}
	var cfg app.Settings
	st.Read(func(s *app.State) { cfg = s.Settings })
	st.PrintConnectionInfo(os.Stdout, cfg.PublicURL, cfg.InstanceName)
	if cfg.PublicURL != cfg.ListenURL {
		fmt.Println("  连接码使用自定义外部地址。请确认反向代理指向", cfg.ListenURL)
	}
	if o.autoTLS() {
		fmt.Println("  自动申请证书需要安全组放行 80 和 443 端口。")
	} else {
		fmt.Println("  请仅对可信来源放行服务地址对应的 TCP 端口：", cfg.ListenURL)
	}
}

func info(o opts) {
	st, err := app.OpenStore(o.data)
	check(err)
	var url, name string
	st.Read(func(s *app.State) {
		url, name = s.Settings.PublicURL, s.Settings.InstanceName
		if url == "" {
			url = s.Settings.ListenURL
		}
	})
	if url == "" {
		check(errors.New("尚未生成连接地址，请先运行 pilothouse setup 或 serve"))
	}
	st.PrintConnectionInfo(os.Stdout, url, name)
}

func serve(o opts, _ []string) {
	a, err := app.NewApp(o.data, version)
	check(err)
	ln, err := o.bind(a.Store)
	check(err)
	addr := ln.Addr().String()
	srv := &http.Server{Addr: addr, Handler: a.Handler(), ReadHeaderTimeout: 15 * time.Second}
	errCh := make(chan error, 2)
	var challenge net.Listener
	if o.cert != "" {
		cert, err := tls.LoadX509KeyPair(o.cert, o.key)
		check(err)
		srv.TLSConfig = &tls.Config{Certificates: []tls.Certificate{cert}}
	} else if o.autoTLS() {
		challenge, err = net.Listen("tcp", ":80")
		check(err)
	}
	host, err := o.recordListener(a.Store, ln, false)
	check(err)
	if challenge != nil {
		m := &autocert.Manager{
			Prompt: autocert.AcceptTOS, HostPolicy: autocert.HostWhitelist(host),
			Cache: autocert.DirCache(filepath.Join(o.data, "certs")),
		}
		srv.TLSConfig = m.TLSConfig()
		go func() { errCh <- http.Serve(challenge, m.HTTPHandler(nil)) }()
		log.Printf("TLS enabled for %s", host)
	}
	a.Start()
	if o.tlsEnabled() {
		go func() { errCh <- srv.ServeTLS(ln, "", "") }()
	} else {
		go func() { errCh <- srv.Serve(ln) }()
	}
	check(notifyReady())
	log.Printf("listening on %s (data %s)", addr, o.data)

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	select {
	case <-sig:
	case err := <-errCh:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("server error: %v", err)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
	a.Shutdown()
}

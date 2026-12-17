package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"log"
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
  pilothouse info                打印连接地址、密钥与连接码
  pilothouse token rotate        重新生成连接密钥
  pilothouse install-agent       安装 / 更新 oh-my-pi (omp)
  pilothouse version

通用 flags:
  --data DIR          数据目录（默认 root: /var/lib/pilothouse，其他: ~/.pilothouse）
  --listen ADDR       监听地址（默认 :8848；启用 TLS 时默认 :443）
  --sslip             用 <公网IP>.sslip.io 自动申请 Let's Encrypt 证书（需开放 80/443）
  --domain NAME       用自己的域名自动申请证书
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

func (o opts) listenAddr() string {
	if o.listen != "" {
		return o.listen
	}
	if o.tlsEnabled() {
		return ":443"
	}
	return ":8848"
}

func (o opts) host() string {
	if o.domain != "" {
		return o.domain
	}
	if o.sslip {
		return app.SslipHost(app.DetectPublicIP())
	}
	return ""
}

func (o opts) publicURL() string {
	addr := o.listenAddr()
	port := addr[strings.LastIndex(addr, ":")+1:]
	if o.tlsEnabled() {
		h := o.host()
		if h == "" {
			h = app.DetectPublicIP()
		}
		if port == "443" {
			return "https://" + h
		}
		return "https://" + h + ":" + port
	}
	return "http://" + app.DetectPublicIP() + ":" + port
}

func (o opts) serveArgs() []string {
	args := []string{"--data", o.data, "--listen", o.listenAddr()}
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
	case "install-agent":
		o, _ := parse(os.Args[2:])
		check(app.InstallOmp(context.Background(), o.mirror, os.Stdout))
	case "version", "--version", "-v":
		fmt.Println("pilothouse", version)
	case "help", "--help", "-h":
		fmt.Print(usage)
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
	token := st.Token()
	pub := o.publicURL()
	_ = st.Write(func(s *app.State) error {
		if s.Settings.PublicURL == "" {
			s.Settings.PublicURL = pub
		}
		return nil
	})
	st.Flush()
	if !o.noAgent {
		fmt.Println("==> 安装 oh-my-pi 编程 Agent")
		if err := app.InstallOmp(context.Background(), o.mirror, os.Stdout); err != nil {
			fmt.Println("！oh-my-pi 安装失败：", err)
			fmt.Println("  可稍后在网页端「设置 → Agent 引擎」中重试；在此之前将使用内置引擎。")
		}
	}
	if !o.noSvc && os.Geteuid() == 0 {
		fmt.Println("==> 注册 systemd 服务 pilothouse")
		if err := app.InstallService(o.serveArgs(), o.data); err != nil {
			fmt.Println("！", err)
			fmt.Println("  手动运行：pilothouse serve", strings.Join(o.serveArgs(), " "))
		} else {
			time.Sleep(1500 * time.Millisecond)
		}
	} else if !o.noSvc {
		fmt.Println("！非 root 用户，跳过 systemd。手动运行：nohup pilothouse serve", strings.Join(o.serveArgs(), " "), "&")
	}
	var name string
	st.Read(func(s *app.State) { name = s.Settings.InstanceName })
	app.PrintConnectionInfo(os.Stdout, pub, token, name)
	if o.tlsEnabled() {
		fmt.Println("  首次 HTTPS 访问时会自动申请证书，可能需要十几秒。请确保 80 和 443 端口已在安全组放行。")
	} else {
		fmt.Println("  请确保安全组 / 防火墙已放行端口", o.listenAddr())
	}
}

func info(o opts) {
	st, err := app.OpenStore(o.data)
	check(err)
	var url, name string
	st.Read(func(s *app.State) { url, name = s.Settings.PublicURL, s.Settings.InstanceName })
	if url == "" {
		url = o.publicURL()
	}
	app.PrintConnectionInfo(os.Stdout, url, st.Token(), name)
}

func serve(o opts, _ []string) {
	a, err := app.NewApp(o.data, version)
	check(err)
	a.Start()
	handler := a.Handler()
	addr := o.listenAddr()
	srv := &http.Server{Addr: addr, Handler: handler, ReadHeaderTimeout: 15 * time.Second}

	errCh := make(chan error, 2)
	switch {
	case o.cert != "":
		go func() { errCh <- srv.ListenAndServeTLS(o.cert, o.key) }()
	case o.sslip || o.domain != "":
		host := o.host()
		m := &autocert.Manager{
			Prompt:     autocert.AcceptTOS,
			HostPolicy: autocert.HostWhitelist(host),
			Cache:      autocert.DirCache(filepath.Join(o.data, "certs")),
		}
		srv.TLSConfig = &tls.Config{GetCertificate: m.GetCertificate, NextProtos: []string{"h2", "http/1.1", "acme-tls/1"}}
		go func() {
			// port 80 answers HTTP-01 challenges and redirects everything else
			errCh <- http.ListenAndServe(":80", m.HTTPHandler(nil))
		}()
		go func() { errCh <- srv.ListenAndServeTLS("", "") }()
		log.Printf("TLS enabled for %s", host)
	default:
		go func() { errCh <- srv.ListenAndServe() }()
	}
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

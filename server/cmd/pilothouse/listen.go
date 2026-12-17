package main

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"

	"pilothouse/internal/app"
)

const firstPort, lastPort = 6000, 7999

// Exclude ports blocked by the Fetch standard, even if they are free locally.
func usablePort(port int) bool {
	switch port {
	case 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697:
		return false
	}
	return port >= firstPort && port <= lastPort
}

func listenRandom(preferred int) (net.Listener, error) {
	bind := func(p int) (net.Listener, error) {
		return net.Listen("tcp", ":"+strconv.Itoa(p))
	}
	if usablePort(preferred) {
		if ln, err := bind(preferred); err == nil {
			return ln, nil
		}
	}
	var lastErr error
	for _, i := range rand.Perm(lastPort - firstPort + 1) {
		p := firstPort + i
		if p == preferred || !usablePort(p) {
			continue
		}
		ln, err := bind(p)
		if err == nil {
			return ln, nil
		}
		lastErr = err
	}
	return nil, fmt.Errorf("6000–7999 内没有可用的监听端口，请通过 --listen 指定其他端口：%w", lastErr)
}

func (o opts) autoTLS() bool { return o.cert == "" && (o.sslip || o.domain != "") }

func (o opts) bind(st *app.Store) (net.Listener, error) {
	if o.listen != "" {
		return net.Listen("tcp", o.listen)
	}
	// Only explicit ACME mode requires the standard TLS port.
	if o.autoTLS() {
		return net.Listen("tcp", ":443")
	}
	var preferred int
	st.Read(func(s *app.State) { preferred = s.Settings.AutoPort })
	return listenRandom(preferred)
}

func (o opts) endpoint(host string, port int) string {
	scheme := "http"
	if o.tlsEnabled() {
		scheme = "https"
		if port == 443 {
			if strings.Contains(host, ":") {
				host = "[" + host + "]"
			}
			return scheme + "://" + host
		}
	}
	return scheme + "://" + net.JoinHostPort(host, strconv.Itoa(port))
}

// An older installation stored only PublicURL. Preserve custom reverse proxy
// URLs on upgrade, but migrate the old generated addresses.
func legacyEndpoint(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Path != "" {
		return false
	}
	return (net.ParseIP(u.Hostname()) != nil && u.Port() == "8848") || strings.HasSuffix(u.Hostname(), ".sslip.io")
}

// Keep the last generated URL separate from a user-configured proxy URL.
func (o opts) recordListener(st *app.Store, ln net.Listener, installing bool) (string, error) {
	port := ln.Addr().(*net.TCPAddr).Port
	var prev app.Settings
	st.Read(func(s *app.State) { prev = s.Settings })
	host := o.domain
	if host == "" && !o.sslip {
		if ip := ln.Addr().(*net.TCPAddr).IP; !ip.IsUnspecified() {
			host = ip.String()
		} else if !installing {
			if u, err := url.Parse(prev.ListenURL); err == nil {
				host = u.Hostname()
			}
		}
	}
	if host == "" {
		host = app.DetectPublicIP()
		if o.sslip {
			host = app.SslipHost(host)
		}
	}
	direct := o.endpoint(host, port)
	autoPort := 0
	if o.listen == "" && !o.autoTLS() {
		autoPort = port
	}
	public := prev.PublicURL
	if public == "" || public == prev.ListenURL || (prev.ListenURL == "" && legacyEndpoint(public)) {
		public = direct
	}
	if err := st.Write(func(s *app.State) error {
		s.Settings.AutoPort, s.Settings.ListenURL, s.Settings.PublicURL = autoPort, direct, public
		return nil
	}); err != nil {
		return "", err
	}
	return host, st.Flush()
}

// A Type=notify unit finishes starting only once the bound URL is on disk.
// setup can then read the actual port, including any retry during handoff.
func notifyReady() error {
	path := os.Getenv("NOTIFY_SOCKET")
	if path == "" {
		return nil
	}
	if path[0] != '/' && path[0] != '@' {
		return errors.New("invalid NOTIFY_SOCKET")
	}
	conn, err := net.Dial("unixgram", path)
	if err != nil {
		return err
	}
	defer conn.Close()
	_, err = conn.Write([]byte("READY=1"))
	return err
}

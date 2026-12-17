package main

import (
	"encoding/base64"
	"encoding/json"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"pilothouse/internal/app"
)

func TestRandomPortHandoffAndConnectionCode(t *testing.T) {
	dir := t.TempDir()
	o := opts{data: dir}
	s, err := app.OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	if o.autoTLS() || strings.Contains(strings.Join(o.serveArgs(), " "), "--listen") {
		t.Fatal("default systemd startup should retry automatic ports")
	}
	// Simulate a competing service taking the port between setup and serve.
	busy, err := o.bind(s)
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()
	port := busy.Addr().(*net.TCPAddr).Port
	if !usablePort(port) {
		t.Fatalf("port %d", port)
	}
	if err := s.Write(func(st *app.State) error {
		st.Settings.AutoPort = port
		st.Settings.ListenURL = o.endpoint("127.0.0.1", port)
		st.Settings.PublicURL = st.Settings.ListenURL
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.Flush(); err != nil {
		t.Fatal(err)
	}
	a, err := app.NewApp(dir, "test")
	if err != nil {
		t.Fatal(err)
	}
	ln, err := o.bind(a.Store)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	actual := ln.Addr().(*net.TCPAddr).Port
	if actual == port || !usablePort(actual) {
		t.Fatalf("bad retry port %d", actual)
	}
	if _, err = o.recordListener(a.Store, ln, false); err != nil {
		t.Fatal(err)
	}
	reopened, err := app.OpenStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	var cfg app.Settings
	reopened.Read(func(st *app.State) { cfg = st.Settings })
	if cfg.AutoPort != actual || cfg.PublicURL != "http://127.0.0.1:"+strconv.Itoa(actual) {
		t.Fatalf("stale saved address: %s", cfg.PublicURL)
	}
	code := app.ConnectionCode(cfg.PublicURL, reopened.Token(), cfg.InstanceName)
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(code, "ph1:"))
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]string
	if err = json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	srv := &http.Server{Handler: a.Handler()}
	go srv.Serve(ln)
	defer srv.Close()
	client := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	req, err := http.NewRequest("GET", decoded["u"]+"/api/settings", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+decoded["t"])
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 200 {
		t.Fatalf("failed to connect: %s", resp.Status)
	}
	if err = srv.Close(); err != nil {
		t.Fatal(err)
	}
	reused, err := o.bind(reopened)
	if err != nil {
		t.Fatal(err)
	}
	defer reused.Close()
	if reused.Addr().(*net.TCPAddr).Port != actual {
		t.Fatal("available port should be reused on restart")
	}
}

func TestPortOptions(t *testing.T) {
	for _, p := range []int{43, 80, 443, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 8000} {
		if usablePort(p) {
			t.Errorf("should skip %d", p)
		}
	}
	if !usablePort(6001) || !usablePort(7999) {
		t.Error("unexpected range")
	}
	o := opts{cert: "cert.pem", key: "key.pem", domain: "ops.example.com"}
	if o.autoTLS() || o.endpoint(o.domain, 7100) != "https://ops.example.com:7100" {
		t.Error("existing certificate must support random ports")
	}
	if got := (opts{}).endpoint("::1", 7188); got != "http://[::1]:7188" {
		t.Errorf("IPv6: %s", got)
	}
	if !(opts{sslip: true}).autoTLS() || !(opts{domain: "ops.example.com"}).autoTLS() {
		t.Fatal("explicit automatic TLS ignored")
	}
	o.listen = "127.0.0.1:0"
	ln, err := o.bind(nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	o.listen = ln.Addr().String()
	if duplicate, err := o.bind(nil); err == nil {
		duplicate.Close()
		t.Error("should not silently replace a fixed port")
	}
	if !strings.Contains(strings.Join(o.serveArgs(), " "), "--listen "+o.listen) {
		t.Fatal("explicit listen option not preserved")
	}
}

func TestCustomPublicURLSurvivesSetup(t *testing.T) {
	const proxy = "https://ops.example.test"
	if !legacyEndpoint("http://192.0.2.1:8848") || !legacyEndpoint("https://192-0-2-1.sslip.io") || legacyEndpoint(proxy) {
		t.Fatal("incorrect legacy address detection")
	}
	st, err := app.OpenStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err = st.Write(func(s *app.State) error { s.Settings.PublicURL = proxy; return nil }); err != nil {
		t.Fatal(err)
	}
	o := opts{listen: "127.0.0.1:0"}
	ln, err := o.bind(st)
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	if _, err = o.recordListener(st, ln, true); err != nil {
		t.Fatal(err)
	}
	st.Read(func(s *app.State) {
		if s.Settings.PublicURL != proxy || s.Settings.ListenURL != "http://"+ln.Addr().String() {
			t.Error("wrong proxy or direct URL")
		}
	})
}

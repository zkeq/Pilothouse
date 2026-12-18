package app

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDirectLogin(t *testing.T) {
	a, _ := testAgent(t)
	cli, err := OpenStore(a.Store.Dir())
	if err != nil {
		t.Fatal(err)
	}
	base := "http://127.0.0.1:7123"
	ticket := func() string {
		link, err := cli.loginLink(base)
		if err != nil || strings.Contains(link, cli.Token()) || !strings.HasPrefix(link, base+"/connect#login=") {
			t.Fatal("invalid login URL")
		}
		return strings.Split(link, "#login=")[1]
	}
	h := a.Handler()
	exchange := func(origin, code string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", base+"/api/login/exchange", strings.NewReader(fmt.Sprintf(`{"ticket":%q}`, code)))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	first := ticket()
	if exchange("https://other.example", first).Code != 403 {
		t.Fatal("cross-origin exchange")
	}
	if exchange(base, strings.Repeat("0", 48)).Code != 401 {
		t.Fatal("invalid ticket accepted")
	}
	results := make(chan *httptest.ResponseRecorder, 8)
	for i := 0; i < cap(results); i++ {
		go func() { results <- exchange(base, first) }()
	}
	var session struct {
		Token     string
		ExpiresAt int64
	}
	n := 0
	for i := 0; i < cap(results); i++ {
		w := <-results
		if w.Code == 401 {
			continue
		}
		if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Access-Control-Allow-Origin") != "" ||
			strings.Contains(w.Body.String(), cli.Token()) || json.Unmarshal(w.Body.Bytes(), &session) != nil {
			t.Fatal("invalid exchange response")
		}
		n++
	}
	if n != 1 || session.ExpiresAt <= time.Now().Unix() {
		t.Fatalf("ticket must work exactly once, got %d successes", n)
	}
	allowed := func(tok string) bool {
		r := httptest.NewRequest("GET", base+"/api/settings", nil)
		r.Header.Set("Authorization", "Bearer "+tok)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code == 200
	}
	if !allowed(session.Token) || allowed(session.Token+"0") || !allowed(cli.Token()) {
		t.Fatal("invalid session authorization")
	}
	expired := ticket()
	path := filepath.Join(cli.Dir(), "login-tickets", loginMAC(cli.Token(), "login:"+expired))
	old := time.Now().Add(-2 * loginTTL)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	if exchange(base, expired).Code != 401 {
		t.Fatal("expired ticket")
	}
	next := ticket()
	a.Store.ResetToken()
	if allowed(session.Token) || exchange(base, next).Code != 401 {
		t.Fatal("key rotation did not revoke access")
	}
}

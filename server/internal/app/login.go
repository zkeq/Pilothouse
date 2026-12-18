package app

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const loginTTL = 10 * time.Minute
const browserTTL = 7 * 24 * time.Hour

func loginMAC(key, value string) string {
	mac := hmac.New(sha256.New, []byte(key))
	mac.Write([]byte(value))
	return hex.EncodeToString(mac.Sum(nil))
}

// setup/info run in separate processes from serve. Only a keyed digest is
// stored on disk. Exclusive creation of a second marker serializes redemption
// across processes, including platforms that defer file deletion.
func (s *Store) loginLink(base string) (string, error) {
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" ||
		u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.Trim(u.Path, "/") != "" {
		return "", fmt.Errorf("请使用服务端根地址")
	}
	dir := filepath.Join(s.Dir(), "login-tickets")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	for _, e := range entries {
		if f, err := e.Info(); err == nil && f.Mode().IsRegular() && time.Since(f.ModTime()) >= loginTTL {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
	ticket := NewSecret("")
	path := filepath.Join(dir, loginMAC(s.Token(), "login:"+ticket))
	if err := os.WriteFile(path, nil, 0600); err != nil {
		return "", err
	}
	u.Path, u.Fragment = "/connect", "login="+ticket
	return u.String(), nil
}

func (a *App) exchangeLogin(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	origin, err := url.Parse(r.Header.Get("Origin"))
	if err != nil || !strings.EqualFold(origin.Host, r.Host) || origin.User != nil ||
		(origin.Scheme != "https" && (origin.Scheme != "http" || r.TLS != nil)) ||
		(r.Header.Get("Sec-Fetch-Site") != "" && r.Header.Get("Sec-Fetch-Site") != "same-origin") {
		return nil, apiError{403, "请从服务端页面打开直达链接"}
	}
	var in struct{ Ticket string }
	r.Body = http.MaxBytesReader(w, r.Body, 512)
	if r.Header.Get("Content-Type") != "application/json" || decode(r, &in) != nil || len(in.Ticket) != 48 {
		return nil, badRequest("直达链接格式错误")
	}
	key := a.Store.Token()
	path := filepath.Join(a.Store.Dir(), "login-tickets", loginMAC(key, "login:"+in.Ticket))
	info, err := os.Stat(path)
	invalid := apiError{401, "直达链接已使用或已过期"}
	if err != nil || time.Since(info.ModTime()) >= loginTTL {
		return nil, invalid
	}
	claim, err := os.OpenFile(path+".used", os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, invalid
	}
	_ = claim.Close()
	_ = os.Remove(path)
	// Issue a separate, expiring admin session. Rotating the key invalidates
	// both pending tickets and browser sessions without a second token store.
	exp := time.Now().Add(browserTTL).Unix()
	session := fmt.Sprintf("ph_web_%d_%s", exp, NewSecret(""))
	var name string
	a.Store.Read(func(st *State) { name = st.Settings.InstanceName })
	return map[string]any{"token": session + "." + loginMAC(key, session), "expiresAt": exp, "name": name}, nil
}

func validBrowserSession(token, key string) bool {
	data, sig, ok := strings.Cut(token, ".")
	if !ok || !strings.HasPrefix(data, "ph_web_") || len(sig) != 64 {
		return false
	}
	stamp, _, ok := strings.Cut(strings.TrimPrefix(data, "ph_web_"), "_")
	exp, err := strconv.ParseInt(stamp, 10, 64)
	return ok && err == nil && time.Now().Unix() < exp && hmac.Equal([]byte(sig), []byte(loginMAC(key, data)))
}

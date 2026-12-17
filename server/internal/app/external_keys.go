package app

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"
)

const externalLifetime = 30 * 24 * time.Hour

// Only metadata is persisted. The owner can retrieve the same bearer again,
// and rotating the instance key invalidates every previously issued bearer.
type externalKey struct {
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	Scope       string     `json:"scope"`
	Credentials []string   `json:"credentials"`
	CreatedAt   time.Time  `json:"createdAt"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	LastUsed    *time.Time `json:"lastUsed,omitempty"`
}

func (s *State) removeExpiredKeys(now time.Time) bool {
	n := len(s.ExternalKeys)
	s.ExternalKeys = slices.DeleteFunc(s.ExternalKeys, func(k externalKey) bool { return !now.Before(k.ExpiresAt) })
	return n != len(s.ExternalKeys)
}

func externalMAC(master string, fields ...string) string {
	h := hmac.New(sha256.New, []byte(master))
	data, _ := json.Marshal(fields)
	h.Write(data)
	return base64.RawURLEncoding.EncodeToString(h.Sum(nil))
}

func (k externalKey) bearer(master string) string {
	return "pha_" + k.ID + "." + externalMAC(master, "agent/v1", k.ID, k.Scope, k.ExpiresAt.UTC().Format(time.RFC3339Nano), strings.Join(k.Credentials, ","))
}

// A grant identifies one selected service credential at its current version.
// Replacing a service secret never grants access to its replacement.
type serviceCredential struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Target string `json:"target"`
	value  string
}

func (s *State) shareableCredentials() []serviceCredential {
	list := []serviceCredential{}
	add := func(kind, target, name, value string) {
		if value == "" || value == s.Token {
			return
		}
		id := "cred_" + externalMAC(s.Token, "service/v1", kind, target, value)[:22]
		list = append(list, serviceCredential{ID: id, Name: name, Kind: kind, Target: target, value: value})
	}
	for _, p := range s.Projects {
		add("ingest", p.ID, p.Name+" · 项目上报", p.IngestToken)
	}
	add("model", s.Settings.ModelBaseURL, "模型服务 · API Key", s.Settings.ModelAPIKey)
	for _, ch := range s.Channels {
		for _, field := range []string{"token", "key", "botToken", "sendKey", "webhook", "authorization"} {
			add("channel."+field, ch.ID, ch.Name+" · "+field, ch.Config[field])
		}
	}
	return list
}

func (a *App) manageExternalKeys(w http.ResponseWriter, r *http.Request) (any, error) {
	w.Header().Set("Cache-Control", "no-store")
	now := time.Now().UTC()
	id := r.PathValue("id")
	if r.Method == http.MethodGet {
		var result any
		a.Store.Read(func(s *State) {
			keys := []externalKey{}
			for _, k := range s.ExternalKeys {
				if now.Before(k.ExpiresAt) {
					keys = append(keys, k)
				}
			}
			result = map[string]any{"keys": keys, "credentials": s.shareableCredentials()}
		})
		return result, nil
	}
	if r.Method == http.MethodPost && id != "" {
		var token string
		a.Store.Read(func(s *State) {
			for _, k := range s.ExternalKeys {
				if k.ID == id && now.Before(k.ExpiresAt) {
					token = k.bearer(s.Token)
					break
				}
			}
		})
		if token == "" {
			return nil, notFound("密钥不存在或已过期")
		}
		return map[string]string{"token": token}, nil
	}
	var created externalKey
	if r.Method == http.MethodPost {
		var in struct {
			Name        string   `json:"name"`
			Scope       string   `json:"scope"`
			Credentials []string `json:"credentials"`
		}
		if err := decode(r, &in); err != nil {
			return nil, err
		}
		name := strings.TrimSpace(in.Name)
		if name == "" || len([]rune(name)) > 60 {
			return nil, badRequest("请填写 1 到 60 字的名称")
		}
		if in.Scope != "panel" && in.Scope != "ops" {
			return nil, badRequest("请选择面板编辑或服务器运维权限")
		}
		slices.Sort(in.Credentials)
		created = externalKey{ID: NewSecret("key_"), Name: name, Scope: in.Scope, Credentials: nonNil(slices.Compact(in.Credentials)), CreatedAt: now, ExpiresAt: now.Add(externalLifetime)}
	}
	err := a.Store.Write(func(s *State) error {
		if r.Method == http.MethodDelete {
			i := slices.IndexFunc(s.ExternalKeys, func(k externalKey) bool { return k.ID == id })
			if i < 0 {
				return notFound("密钥不存在或已过期")
			}
			s.ExternalKeys = slices.Delete(s.ExternalKeys, i, i+1)
			return nil
		}
		allowed := s.shareableCredentials()
		for _, grant := range created.Credentials {
			if !slices.ContainsFunc(allowed, func(c serviceCredential) bool { return c.ID == grant }) {
				return badRequest("所选凭据已更新，请刷新后重新选择")
			}
		}
		s.ExternalKeys = append(s.ExternalKeys, created)
		return nil
	})
	if err != nil {
		return nil, err
	}
	if err := a.Store.Flush(); err != nil {
		return nil, err
	}
	a.Store.Changed("external-keys", "")
	if r.Method == http.MethodDelete {
		return map[string]bool{"ok": true}, nil
	}
	return created, nil
}

func (a *App) authenticateExternal(r *http.Request) (externalKey, error) {
	bearer, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer pha_")
	id, _, split := strings.Cut(bearer, ".")
	denied := apiError{401, "外置 Agent 密钥无效、已撤销或已过期"}
	if !ok || !split || id == "" {
		return externalKey{}, denied
	}
	var key externalKey
	err := a.Store.Write(func(s *State) error {
		now := time.Now().UTC()
		for i := range s.ExternalKeys {
			k := &s.ExternalKeys[i]
			if k.ID != id {
				continue
			}
			if !now.Before(k.ExpiresAt) || !hmac.Equal([]byte(k.bearer(s.Token)), []byte("pha_"+bearer)) {
				return denied
			}
			k.LastUsed = &now
			key = *k
			return nil
		}
		return denied
	})
	return key, err
}

func (a *App) externalCredentials(key externalKey, id string) (any, error) {
	var result any
	a.Store.Read(func(s *State) {
		list := []serviceCredential{}
		for _, c := range s.shareableCredentials() {
			if !slices.Contains(key.Credentials, c.ID) {
				continue
			}
			if id == c.ID {
				result = map[string]any{"credential": c, "value": c.value}
				return
			}
			list = append(list, c)
		}
		if id == "" {
			result = list
		}
	})
	if result == nil {
		return nil, notFound("凭据未授权或已换新")
	}
	return result, nil
}

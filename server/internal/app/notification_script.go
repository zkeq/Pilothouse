package app

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja/parser"
)

type notification struct {
	Phase     string `json:"phase,omitempty"`
	Attempts  int    `json:"attempts,omitempty"`
	ProjectID string `json:"projectId"`
	Project   string `json:"project"`
	Severity  string `json:"severity"`
	Title     string `json:"title"`
	Message   string `json:"message"`
	Test      bool   `json:"test"`
	At        int64  `json:"at"`
}

type preparedMessage struct {
	Method  string
	Headers map[string]string
	Body    json.RawMessage
	Query   string
}

var secretName = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]{0,63}$`)

func scriptEndpoint(c Channel) (*url.URL, error) {
	u, err := url.Parse(c.Config["endpoint"])
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery {
		return nil, errors.New("请填写固定的 HTTPS 接口地址，查询参数由脚本返回，密钥请单独填写")
	}
	return u, nil
}

func validateScriptConfig(c Channel) error {
	if _, err := scriptEndpoint(c); err != nil {
		return err
	}
	var params map[string]any
	if len(c.Config["params"]) > 32768 || json.Unmarshal([]byte(orDefault(c.Config["params"], "{}")), &params) != nil || params == nil {
		return errors.New("公开参数必须是 JSON 对象，最多 32 KB")
	}
	if c.Config["code"] == "" {
		return errors.New("请提供 JavaScript 代码")
	}
	return nil
}

func scriptProgram(code string) (*goja.Program, error) {
	if len(code) == 0 || len(code) > 64*1024 {
		return nil, errors.New("请提供 64 KB 以内的 JavaScript 代码")
	}
	// Disable source map resolution even at compile time. No filesystem or network imports.
	ast, err := goja.Parse("channel.js", code, parser.WithDisableSourceMaps)
	if err != nil {
		return nil, errors.New("通知代码语法错误，请检查 JavaScript")
	}
	program, err := goja.CompileAST(ast, true)
	if err != nil {
		return nil, errors.New("通知代码无法编译")
	}
	return program, nil
}

// Each execution gets a new JS realm. The only host functions are deterministic
// encoding/signature helpers. Never include thrown values or request bodies in errors.
func runNotificationJS(program *goja.Program, expression string) (result string, err error) {
	vm := goja.New()
	vm.SetParserOptions(parser.WithDisableSourceMaps)
	vm.SetMaxCallStackSize(128)
	timer := time.AfterFunc(300*time.Millisecond, func() { vm.Interrupt("timeout") })
	defer timer.Stop()
	defer func() {
		if recover() != nil {
			result = ""
			err = errors.New("通知代码运行失败")
		}
	}()
	vm.Set("base64", func(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) })
	vm.Set("sha256", func(s string) string { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) })
	vm.Set("hmac", func(algorithm, key, text, format string) string {
		var fn func() hash.Hash
		switch algorithm {
		case "sha1":
			fn = sha1.New
		case "sha256":
			fn = sha256.New
		default:
			panic(vm.NewTypeError("algorithm"))
		}
		k := []byte(key)
		if strings.HasPrefix(key, "hex:") {
			var e error
			k, e = hex.DecodeString(key[4:])
			if e != nil {
				panic(vm.NewTypeError("key"))
			}
		}
		m := hmac.New(fn, k)
		m.Write([]byte(text))
		if format == "base64" {
			return base64.StdEncoding.EncodeToString(m.Sum(nil))
		}
		return hex.EncodeToString(m.Sum(nil))
	})
	if _, e := vm.RunProgram(program); e != nil {
		return "", errors.New("通知脚本初始化失败或超时")
	}
	v, e := vm.RunString(expression)
	if e != nil {
		return "", errors.New("通知脚本执行失败或超时，请检查函数、参数和密钥绑定")
	}
	if s, ok := v.(goja.String); ok && s.Length() <= 128*1024 {
		if value := s.String(); len(value) <= 128*1024 {
			return value, nil
		}
	}
	return "", errors.New("通知脚本返回值无效或超过 128 KB")
}

func buildNotification(c Channel, event notification) (*preparedMessage, *goja.Program, error) {
	if err := validateScriptConfig(c); err != nil {
		return nil, nil, err
	}
	program, err := scriptProgram(c.Config["code"])
	if err != nil {
		return nil, nil, err
	}
	// JSON.parse avoids exposing Go objects or allowing user data to become JS expressions.
	input, _ := json.Marshal([]any{event, json.RawMessage(orDefault(c.Config["params"], "{}")), orSecrets(c.Secrets)})
	quoted, _ := json.Marshal(string(input))
	raw, err := runNotificationJS(program, "JSON.stringify(build(...JSON.parse("+string(quoted)+")))")
	if err != nil {
		return nil, nil, err
	}
	if raw == "null" {
		return nil, program, nil
	}
	var msg preparedMessage
	if json.Unmarshal([]byte(raw), &msg) != nil || len(msg.Body) == 0 && msg.Method == "" && msg.Query == "" {
		return nil, nil, errors.New("build 必须返回请求对象，跳过请返回 null")
	}
	msg.Method = strings.ToUpper(orDefault(msg.Method, "POST"))
	switch msg.Method {
	case "POST", "GET", "PUT", "PATCH":
	default:
		return nil, nil, errors.New("不支持的请求方法")
	}
	if len(msg.Query) > 16384 || strings.ContainsAny(msg.Query, "\r\n#") || strings.HasPrefix(msg.Query, "?") {
		return nil, nil, errors.New("请返回已编码且不含问号前缀的 query")
	}
	for k := range msg.Headers {
		switch strings.ToLower(k) {
		case "host", "connection", "proxy-authorization", "transfer-encoding", "content-length", "upgrade", "trailer":
			return nil, nil, errors.New("禁止覆盖传输层请求头")
		}
	}
	return &msg, program, nil
}

func orSecrets(m map[string]string) map[string]string {
	if m == nil {
		return map[string]string{}
	}
	return m
}

func (m *preparedMessage) request(ctx context.Context, c Channel) (*http.Request, error) {
	u, err := scriptEndpoint(c)
	if err != nil {
		return nil, err
	}
	u.RawQuery = m.Query
	data := []byte(m.Body)
	if len(data) > 0 && data[0] == '"' {
		var s string
		if json.Unmarshal(data, &s) != nil {
			return nil, errors.New("请求体格式无效")
		}
		data = []byte(s)
	}
	req, err := http.NewRequestWithContext(ctx, m.Method, u.String(), bytes.NewReader(data))
	if err != nil {
		return nil, errors.New("构造通知请求失败")
	}
	req.Header.Set("Content-Type", "application/json")
	for key, value := range m.Headers {
		req.Header.Set(key, value)
	}
	return req, nil
}

// Resolve once and dial that public address, keeping the original TLS hostname.
func dialNotification(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	for _, ip := range ips {
		ip = ip.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is4() && ip.As4()[0] == 100 && ip.As4()[1]&0xc0 == 64) {
			continue
		}
		conn, err := (&net.Dialer{Timeout: 4 * time.Second}).DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if err == nil {
			return conn, nil
		}
	}
	return nil, errors.New("无法连接公网通知服务")
}

var scriptClient = &http.Client{
	Transport: &http.Transport{DialContext: dialNotification, DisableKeepAlives: true},
	Timeout:   12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

type channelResult struct {
	messageID string
	Sent      bool   `json:"sent"`
	Skipped   bool   `json:"skipped,omitempty"`
	Preview   bool   `json:"preview,omitempty"`
	Method    string `json:"method,omitempty"`
	HTTP      int    `json:"http,omitempty"`
}

func deliverScript(ctx context.Context, client *http.Client, c Channel, event notification, preview bool) (channelResult, error) {
	r := channelResult{Preview: preview}
	msg, program, err := buildNotification(c, event)
	if err != nil {
		return r, err
	}
	if msg == nil {
		r.Skipped = true
		return r, nil
	}
	req, err := msg.request(ctx, c)
	if err != nil {
		return r, err
	}
	r.Method = msg.Method
	if preview {
		return r, nil
	}
	resp, err := client.Do(req)
	if err != nil {
		return r, errors.New("通知请求失败或超时，请核对服务商发送记录后再试")
	}
	defer resp.Body.Close()
	r.HTTP = resp.StatusCode
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return r, fmt.Errorf("通知服务返回 HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024+1))
	if err != nil || len(body) > 64*1024 {
		return r, errors.New("无法校验通知服务响应，请查发送记录")
	}
	var response any = string(body)
	if json.Valid(body) {
		response = json.RawMessage(body)
	}
	encoded, _ := json.Marshal(response)
	str, _ := json.Marshal(string(encoded))
	ok, err := runNotificationJS(program, fmt.Sprintf(`JSON.stringify(typeof accept === "undefined" || accept(%d, JSON.parse(%s)) === true)`, r.HTTP, str))
	if err != nil || ok != "true" {
		return r, errors.New("通知服务未确认受理，请检查模板、参数和服务商记录")
	}
	// Only retain the provider's numeric reference, never arbitrary response data.
	if req.URL.Hostname() == "api.sms.jpush.cn" && req.URL.Path == "/v1/messages" {
		var ack struct {
			ID json.Number `json:"msg_id"`
		}
		if json.Unmarshal(body, &ack) == nil && regexp.MustCompile(`^[0-9]{1,40}$`).MatchString(ack.ID.String()) {
			r.messageID = ack.ID.String()
		}
	}
	r.Sent = true
	return r, nil
}

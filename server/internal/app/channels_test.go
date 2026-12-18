package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

type channelTransport func(*http.Request) (*http.Response, error)

func (fn channelTransport) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestScriptDelivery(t *testing.T) {
	ctx := context.Background()
	c := Channel{Type: "script", Config: map[string]string{
		"endpoint": "https://example.invalid/messages", "params": `{"template":42}`,
		"code": `function build(e,p,s){
    if (!e.test) return null;
    return {headers:{Authorization:"Basic "+base64(s.key+":"+s.pass)},query:"v=1",body:{template:p.template,title:e.title,signature:hmac("sha256","key","message","hex")}};
 }
 function accept(status, data){return status===201 && !!data.msg_id}`,
	}, Secrets: map[string]string{"key": "abc", "pass": "xyz"}}
	count := 0
	reply := `{"msg_id":"123"}`
	client := &http.Client{Transport: channelTransport(func(r *http.Request) (*http.Response, error) {
		count++
		var b struct {
			Title, Signature string
			Template         int
		}
		if r.Method != "POST" || r.URL.String() != "https://example.invalid/messages?v=1" || r.Header.Get("Authorization") != "Basic YWJjOnh5eg==" || json.NewDecoder(r.Body).Decode(&b) != nil || b.Title != "消息" || b.Template != 42 || b.Signature != "6e9ef29b75fffc5b7abae527d58fdadb2fe42e7219011976917343065f58ed4a" {
			t.Fatal("incorrect provider request")
		}
		return &http.Response{StatusCode: 201, Body: io.NopCloser(strings.NewReader(reply))}, nil
	})}
	event := notification{Test: true, Title: "消息"}
	if r, err := deliverScript(ctx, client, c, event, true); err != nil || !r.Preview || r.Sent || r.Method != "POST" || count != 0 {
		t.Fatal(r, err)
	}
	if r, err := deliverScript(ctx, client, c, notification{}, false); err != nil || !r.Skipped || count != 0 {
		t.Fatal(r, err)
	}
	if r, err := deliverScript(ctx, client, c, event, false); err != nil || !r.Sent || count != 1 {
		t.Fatal(r, err)
	}
	reply = `{"error":"sensitive-details"}`
	if r, err := deliverScript(ctx, client, c, event, false); err == nil || r.Sent || strings.Contains(err.Error(), "sensitive-details") || count != 2 {
		t.Fatal(r, err)
	}
}

func TestChannelAccessAndBinding(t *testing.T) {
	a, ls := testAgent(t)
	_, panel := issueExternal(t, a, "panel")
	_, ops := issueExternal(t, a, "ops")
	base := externalBase + "/tools/ph_"
	for _, name := range []string{"upsert_channel", "get_channel", "test_channel"} {
		externalRequest(t, a, panel, "POST", base+name, "{}", 403)
	}
	for _, code := range []string{"function build(", "const noBuild=true"} {
		raw, _ := json.Marshal(map[string]string{"code": code, "endpoint": "https://example.invalid", "name": "bad"})
		externalRequest(t, a, ops, "POST", base+"upsert_channel", string(raw), 400)
	}
	response := externalRequest(t, a, ops, "POST", base+"upsert_channel", `{"project_id":"p","name":"events","min_severity":"critical","endpoint":"https://example.invalid","code":"function build(e,p,s){if(s.apiKey!=='dummy'+'-placeholder') throw Error(s.apiKey); if(!e.test) return null; return {body:e}}"}`, 200)
	var saved struct{ Result struct{ ID string } }
	if json.Unmarshal([]byte(response), &saved) != nil || saved.Result.ID == "" {
		t.Fatal(response)
	}
	id := saved.Result.ID
	path := "/api/channels/" + id
	ref := `{"id":"` + id + `"}`
	if a.channels(id, false)[0].Enabled {
		t.Fatal("script should default to off")
	}
	externalRequest(t, a, ops, "POST", base+"upsert_channel", `{"id":"`+id+`","secrets":{"apiKey":"foo"}}`, 400)
	topologyRequest(t, a, "PATCH", path, `{"secrets":{"apiKey":"dummy-placeholder"}}`, 200)
	topologyRequest(t, a, "PATCH", path, `{"config":{"endpoint":"https://other.invalid"}}`, 400)
	externalRequest(t, a, ops, "POST", base+"upsert_channel", `{"id":"`+id+`","name":"changed","enabled":true}`, 200)
	for _, raw := range []string{externalRequest(t, a, ops, "POST", base+"get_channel", ref, 200), topologyRequest(t, a, "GET", "/api/channels", "", 200)} {
		if strings.Contains(raw, "dummy-placeholder") || !strings.Contains(raw, "apiKey") || !strings.Contains(raw, "changed") {
			t.Fatal("invalid masked read")
		}
	}
	if !strings.Contains(externalRequest(t, a, ops, "POST", base+"test_channel", ref, 200), `"preview":true`) {
		t.Fatal("missing preview")
	}
	if !strings.Contains(topologyRequest(t, a, "POST", path+"/test?preview=1", "", 200), `"preview":true`) {
		t.Fatal("missing owner preview")
	}
	out, err := a.Agents.ExecTool(context.Background(), ls, "ph_get_channel", map[string]any{"id": id})
	if err != nil || strings.Contains(out, "dummy-placeholder") || !strings.Contains(out, "changed") {
		t.Fatal("agent read", err)
	}
	if needsApproval("write", "ph_test_channel", nil) || !needsApproval("write", "ph_test_channel", map[string]any{"send": true}) {
		t.Fatal("incorrect test approval")
	}
	if sent, failed := a.Alerts.Notify("p", "critical", "title", "body"); sent != 0 || failed != 0 {
		t.Fatal("skip counted as push")
	}
	topologyRequest(t, a, "PATCH", path, `{"secrets":{"apiKey":""}}`, 200)
	if sent, failed := a.Alerts.Notify("p", "info", "title", "body"); sent+failed != 0 {
		t.Fatal("level not filtered")
	}
	if sent, failed := a.Alerts.Notify("other", "critical", "title", "body"); sent+failed != 0 {
		t.Fatal("wrong project")
	}
	if sent, failed := a.Alerts.Notify("p", "critical", "title", "body"); failed != 1 || sent != 0 {
		t.Fatal("missing binding should fail")
	}
	externalRequest(t, a, panel, "POST", base+"delete", `{"entity":"channel","id":"`+id+`"}`, 400)
	externalRequest(t, a, ops, "POST", base+"delete", `{"entity":"channel","id":"`+id+`"}`, 200)
	if len(a.channels("", false)) > 0 {
		t.Fatal("channel left behind")
	}
}

func TestNotificationGuardrails(t *testing.T) {
	for _, endpoint := range []string{"http://example.invalid", "https://user:pass@example.invalid", "https://example.invalid?a=b"} {
		if _, err := scriptEndpoint(Channel{Config: map[string]string{"endpoint": endpoint}}); err == nil {
			t.Error("invalid endpoint accepted")
		}
	}
	for _, address := range []string{"127.0.0.1:443", "[::1]:443", "169.254.169.254:443", "192.168.1.1:443", "100.64.0.1:443"} {
		if _, err := dialNotification(context.Background(), "tcp", address); err == nil || !strings.Contains(err.Error(), "公网") {
			t.Fatal("private target was not blocked")
		}
	}
	for _, code := range []string{"while(true){}", "throw Error(s.key)", "return {headers:{Host:'other'},body:{}}", "return fetch('https://example.invalid')"} {
		c := Channel{Config: map[string]string{"endpoint": "https://example.invalid", "code": "function build(e,p,s){" + code + "}"}, Secrets: map[string]string{"key": "sensitive-value"}}
		if _, _, err := buildNotification(c, notification{}); err == nil || strings.Contains(err.Error(), "sensitive-value") {
			t.Fatal("unsafe script outcome")
		}
	}
}

package app

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestStreamingPrompt(t *testing.T) {
	a, ls := testAgent(t)
	// Use the dummy model key inside the user message to verify delivery.
	const prompt = "  测试我是 unit-test-model-key，请按原样传递  \n"
	release := make(chan struct{})
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Stream   bool
			Messages []struct{ Content string }
		}
		if json.NewDecoder(r.Body).Decode(&in) != nil || !in.Stream || len(in.Messages) == 0 || in.Messages[len(in.Messages)-1].Content != prompt {
			t.Error("did not request a stream with the original message")
		}
		w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"正在检查🚀\"}}]}\r\n\r\n")
		w.(http.Flusher).Flush()
		select {
		case <-release:
		case <-r.Context().Done():
			return
		case <-time.After(5 * time.Second):
			t.Error("no first delta")
			return
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"完成\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer mock.Close()
	_ = a.Store.Write(func(st *State) error {
		st.Settings.Engine = "builtin"
		st.Settings.Model = "test"
		st.Settings.ModelBaseURL = mock.URL
		return nil
	})
	server := httptest.NewServer(a.Handler())
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	path := server.URL + "/api/agent/sessions/" + ls.id
	request := func(method, suffix string, body io.Reader) *http.Response {
		req, _ := http.NewRequestWithContext(ctx, method, path+suffix, body)
		req.Header.Set("Authorization", "Bearer "+a.Store.Token())
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != 200 {
			t.Fatalf("%s %d", suffix, resp.StatusCode)
		}
		return resp
	}
	events := request("GET", "/stream", nil)
	defer events.Body.Close()
	payload, _ := json.Marshal(map[string]any{"text": prompt})
	request("POST", "/prompt", strings.NewReader(string(payload))).Body.Close()
	sc := bufio.NewScanner(events.Body)
	sawFirst := false
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		var ev struct {
			Type string
			Data struct {
				Text   string
				Offset int
				Role   string
			}
		}
		_ = json.Unmarshal([]byte(line[6:]), &ev)
		if ev.Type == "delta" && !sawFirst {
			if ev.Data.Text != "正在检查🚀" {
				t.Fatal("expected first fragment")
			}
			snap := request("GET", "", nil)
			var data struct {
				Busy    bool
				Session AgentSession
			}
			_ = json.NewDecoder(snap.Body).Decode(&data)
			snap.Body.Close()
			if !data.Busy || len(data.Session.Items) != 2 || data.Session.Items[0].Text != prompt || data.Session.Items[1].Text != "正在检查🚀" {
				t.Fatal("live snapshot missing or prompt changed")
			}
			sawFirst = true
			close(release)
		} else if ev.Type == "delta" && ev.Data.Offset != 6 {
			t.Fatal("invalid UTF-16 offset")
		}
		if ev.Type == "item" && ev.Data.Role == "assistant" && ev.Data.Text == "正在检查🚀完成" && sawFirst {
			return
		}
	}
	t.Fatalf("no final item: %v", sc.Err())
}

func TestToolFragments(t *testing.T) {
	input := `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"a","function":{"name":"ph_overview","arguments":"{\"pro"}},{"index":1,"id":"b","function":{"name":"ph_tasks","arguments":"{}"}}]}}]}
data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ject_id\":\"p\"}"}}]},"finish_reason":"tool_calls"}]}
data: [DONE]
`
	reply, err := readCompletion(strings.NewReader(input), func(string) {})
	if err != nil {
		t.Fatal(err)
	}
	calls := reply["tool_calls"].([]any)
	if len(calls) != 2 || calls[0].(map[string]any)["function"].(map[string]any)["arguments"] != `{"project_id":"p"}` {
		t.Fatal("tool call fragments not joined")
	}
	if _, err := readCompletion(strings.NewReader(strings.Split(input, "\n")[0]), func(string) {}); err == nil {
		t.Fatal("partial call accepted")
	}
}

func TestOmpProgress(t *testing.T) {
	a, ls := testAgent(t)
	ch := a.Hub().Subscribe(a.Agents.topic(ls.id))
	p := &ompProc{ready: make(chan struct{}), done: make(chan struct{})}
	defer close(p.done)
	a.Agents.readOmp(ls, p, strings.NewReader(`{"type":"message_update","messageId":"m","assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"第一段"}}
{"type":"message_update","messageId":"m","assistantMessageEvent":{"type":"text_end","contentIndex":0,"content":"第一段和第二段"}}
{"type":"tool_execution_start","toolName":"bash","toolCallId":"a","args":{"command":"test"}}
{"type":"tool_execution_update","toolName":"bash","toolCallId":"a","partialResult":{"content":[{"type":"text","text":"正在运行"}]}}
{"type":"tool_execution_end","toolName":"bash","toolCallId":"a","result":"完成"}
`))
	for _, typ := range []string{"item", "delta", "item", "item", "tool_progress", "item"} {
		select {
		case ev := <-ch:
			if ev.Type != typ {
				t.Fatal(ev.Type, typ)
			}
		default:
			t.Fatal("missing", typ)
		}
	}
}

func TestShortModelKey(t *testing.T) {
	a, ls := testAgent(t)
	_ = a.Store.Write(func(st *State) error { st.Settings.ModelAPIKey = "1"; st.Projects[0].ID = "prj_ab1c12"; return nil })
	plain := `{"id":"prj_ab1c12","name":"api-1","port":18080,"mem":11.1}`
	if a.Agents.redact(plain) != plain {
		t.Error("damaged non-secret data")
	}
	if strings.Contains(a.Agents.redact("Authorization: Bearer 1"), "1") {
		t.Error("credential should not be echoed by a tool")
	}
	reply, err := a.Agents.ExecTool(t.Context(), ls, "ph_overview", map[string]any{"project_id": "Project"})
	if err != nil || !strings.Contains(reply, "prj_ab1c12") {
		t.Fatal("project lookup failed")
	}
}

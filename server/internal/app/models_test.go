package app

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func checkModelAuth(t *testing.T, r *http.Request, protocol string) {
	t.Helper()
	var bearer, anthropic, google string
	switch protocol {
	case "anthropic":
		anthropic = "test-key"
		if r.Header.Get("anthropic-version") == "" {
			t.Error("missing version header")
		}
	case "gemini":
		google = "test-key"
	default:
		bearer = "Bearer test-key"
	}
	if r.Header.Get("Authorization") != bearer || r.Header.Get("x-api-key") != anthropic || r.Header.Get("x-goog-api-key") != google {
		t.Errorf("unexpected auth headers for %s", protocol)
	}
}

func TestModelSettings(t *testing.T) {
	a, _ := testAgent(t)
	current := topologyRequest(t, a, "GET", "/api/settings", "", 200)
	if !strings.Contains(current, `"modelProtocol":"openai"`) {
		t.Fatal("legacy settings lost OpenAI default")
	}
	topologyRequest(t, a, "PATCH", "/api/settings", `{"modelProtocol":"invalid"}`, 400)
	for protocol, api := range modelAPIs {
		t.Run(protocol, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				checkModelAuth(t, r, protocol)
				if protocol == "gemini" {
					if r.URL.Path != "/v1beta/models" {
						t.Error(r.URL.Path)
					}
					if r.URL.Query().Get("pageToken") == "p/2" {
						fmt.Fprint(w, `{"models":[{"name":"models/a","supportedGenerationMethods":["generateContent"]}]}`)
					} else {
						fmt.Fprint(w, `{"models":[{"name":"models/embed","supportedGenerationMethods":["embedContent"]},{"name":"models/b"}],"nextPageToken":"p/2"}`)
					}
					return
				}
				if r.URL.Path != "/v1/models" {
					t.Error(r.URL.Path)
				}
				if protocol == "anthropic" {
					if r.URL.Query().Get("after_id") == "b" {
						fmt.Fprint(w, `{"data":[{"id":"a"}],"has_more":false}`)
					} else {
						fmt.Fprint(w, `{"data":[{"id":"b"}],"has_more":true,"last_id":"b"}`)
					}
					return
				}
				fmt.Fprint(w, `{"data":[{"id":"b"},{"id":"a"},{"id":"a"}]}`)
			}))
			defer srv.Close()
			base := srv.URL + "/v1"
			wantBase := base
			switch protocol {
			case "anthropic":
				wantBase = srv.URL
			case "gemini":
				base = srv.URL
				wantBase = srv.URL + "/v1beta"
			}
			body := fmt.Sprintf(`{"modelProtocol":%q,"modelBaseUrl":%q,"model":"chosen","modelApiKey":"test-key"}`, protocol, base)
			saved := topologyRequest(t, a, "PATCH", "/api/settings", body, 200)
			if !strings.Contains(saved, `"modelProtocol":"`+protocol+`"`) || strings.Contains(saved, "test-key") {
				t.Fatal("settings did not round-trip safely")
			}
			result := topologyRequest(t, a, "POST", "/api/settings/models/discover", fmt.Sprintf(`{"baseUrl":%q}`, base), 200)
			if !strings.Contains(result, `"models":["a","b"]`) {
				t.Error(result)
			}
			var s Settings
			a.Store.Read(func(st *State) { s = st.Settings })
			for i := 0; i < 210; i++ {
				s.Models = append(s.Models, fmt.Sprint(i))
			}
			s.Models = append(s.Models, s.Model)
			dir, err := a.Agents.writeOmpConfig(s)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := os.ReadFile(filepath.Join(dir, "models.yml"))
			if err != nil {
				t.Fatal(err)
			}
			yml := string(raw)
			if !strings.Contains(yml, "api: "+api+"\n") || !strings.Contains(yml, "baseUrl: "+yamlStr(wantBase)) || !strings.Contains(yml, `id: "chosen"`) || strings.Contains(yml, "test-key") {
				t.Fatal("unexpected provider configuration")
			}
		})
	}
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" || r.Header.Get("x-api-key") != "" || r.Header.Get("x-goog-api-key") != "" {
			t.Error("forwarded key to different server")
		}
		fmt.Fprint(w, `{"data":[{"id":"a"}]}`)
	}))
	defer other.Close()
	topologyRequest(t, a, "POST", "/api/settings/models/discover", fmt.Sprintf(`{"baseUrl":%q,"modelProtocol":"openai"}`, other.URL), 200)
	saved := topologyRequest(t, a, "PATCH", "/api/settings", fmt.Sprintf(`{"modelBaseUrl":%q}`, other.URL), 200)
	if !strings.Contains(saved, `"hasApiKey":false`) {
		t.Fatal("old key retained on URL change")
	}
}

func TestModelProtocolTurns(t *testing.T) {
	const tool = "ph_overview"
	tests := []struct{ protocol, route, toolField, replay, stream, final string }{
		{"openai", "/v1/chat/completions", "parameters", `"tool_call_id":"c1"`,
			`data: {"choices":[{"delta":{"content":"Hi","tool_calls":[{"index":0,"id":"c1","function":{"name":"ph_overview","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}
`, `{"choices":[{"message":{"content":"Done"}}]}`},
		{"responses", "/v1/responses", "parameters", `"type":"function_call_output"`,
			`data: {"type":"response.output_text.delta","delta":"Hi"}
data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"c1","name":"ph_overview","arguments":"{}"}}
data: {"type":"response.completed","response":{"status":"completed"}}
`, `{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Done"}]}]}`},
		{"anthropic", "/v1/messages", "input_schema", `"tool_use_id":"c1"`,
			`data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}
data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}
data: {"type":"content_block_stop","index":0}
data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"c1","name":"ph_overview","input":{}}}
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{"}}
data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"}"}}
data: {"type":"content_block_stop","index":1}
data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}
data: {"type":"message_stop"}
`, `{"content":[{"type":"text","text":"Done"}],"stop_reason":"end_turn"}`},
		{"gemini", "/v1beta/models/test:streamGenerateContent?alt=sse", "parametersJsonSchema", `"functionResponse"`,
			`data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}
data: {"candidates":[{"content":{"parts":[{"thoughtSignature":"signature","functionCall":{"name":"ph_overview","args":{}}}]}}]}
data: {"candidates":[{"finishReason":"STOP"}]}
`, `{"candidates":[{"content":{"parts":[{"text":"Done"}]},"finishReason":"STOP"}]}`},
	}
	for _, tc := range tests {
		t.Run(tc.protocol, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				checkModelAuth(t, r, tc.protocol)
				raw, _ := io.ReadAll(r.Body)
				body := string(raw)
				if r.URL.RequestURI() != tc.route || !json.Valid(raw) || !strings.Contains(body, "sys-prompt") || !strings.Contains(body, tc.toolField) {
					t.Errorf("invalid request to %s", r.URL.RequestURI())
				}
				if strings.Contains(body, "result-ok") {
					if !strings.Contains(body, tc.replay) || !strings.Contains(body, tool) {
						t.Error("tool replay missing")
					}
					if tc.protocol == "gemini" && !strings.Contains(body, `"thoughtSignature":"signature"`) {
						t.Error("signature lost")
					}
					fmt.Fprint(w, tc.final)
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprint(w, tc.stream)
			}))
			defer srv.Close()
			s := Settings{ModelProtocol: tc.protocol, Model: "test", ModelAPIKey: "test-key", ModelBaseURL: srv.URL + "/v1"}
			if tc.protocol == "gemini" {
				s.ModelBaseURL = srv.URL + "/v1beta/"
			}
			msgs := []map[string]any{{"role": "system", "content": "sys-prompt"}, {"role": "user", "content": "hello"}}
			tools := []map[string]any{{"type": "function", "function": map[string]any{"name": tool, "description": "overview", "parameters": obj(map[string]any{})}}}
			var output string
			emit := func(d string) { output += d }
			first, err := chatCompletion(context.Background(), s, msgs, tools, emit)
			if err != nil {
				t.Fatal(err)
			}
			calls, _ := first["tool_calls"].([]any)
			if len(calls) != 1 || output != "Hi" {
				t.Fatal("missing deltas or tool call")
			}
			call := calls[0].(map[string]any)
			if call["function"].(map[string]any)["name"] != tool {
				t.Fatal("wrong function")
			}
			msgs = append(msgs, first, map[string]any{"role": "tool", "tool_call_id": call["id"], "content": "result-ok"})
			last, err := chatCompletion(context.Background(), s, msgs, tools, emit)
			if err != nil || last["content"] != "Done" || output != "HiDone" {
				t.Fatalf("reply mismatch %v %q", err, output)
			}
			partial := strings.NewReader(strings.TrimSuffix(tc.stream, "\n")[:strings.LastIndex(strings.TrimSuffix(tc.stream, "\n"), "data:")])
			switch tc.protocol {
			case "openai":
				_, err = readCompletion(partial, emit)
			case "responses":
				_, err = readResponses(partial, true, emit)
			case "anthropic":
				_, err = readAnthropicStream(partial, emit)
			case "gemini":
				_, err = readGemini(partial, true, emit)
			}
			if err == nil {
				t.Error("truncated stream accepted")
			}
		})
	}
}

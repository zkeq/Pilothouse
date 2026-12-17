package app

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// The builtin engine is a compact OpenAI-compatible tool-calling loop. It keeps
// Pilothouse usable before oh-my-pi is installed, or when omp cannot start.

var bashTool = ToolDef{Name: "bash", Description: "在 Pilothouse 主机上执行 bash 命令（安装 CLI、调用厂商 CLI、读写文件）。长时间或交互式命令请放到后台并写日志。", Parameters: obj(map[string]any{
	"command": pStr("要执行的命令"), "timeout_sec": pNum("超时，默认 120"),
}, "command")}

func (m *AgentManager) runBuiltin(ctx context.Context, ls *liveSession, settings Settings, text string) error {
	ls.mu.Lock()
	if ls.history == nil {
		ls.history = []map[string]any{{"role": "system", "content": m.systemPrompt(ls) + "\n\n（当前使用内置引擎：可用工具为 bash 与 ph_* 系列。）"}}
	}
	ls.history = append(ls.history, map[string]any{"role": "user", "content": text})
	ls.mu.Unlock()

	tools := []map[string]any{}
	for _, t := range append([]ToolDef{bashTool}, hostTools...) {
		tools = append(tools, map[string]any{"type": "function", "function": map[string]any{"name": t.Name, "description": t.Description, "parameters": t.Parameters}})
	}
	workspace := filepath.Join(m.app.Store.Dir(), "agent", "workspaces", orDefault(ls.effectiveProject(), "global"))
	_ = os.MkdirAll(workspace, 0o700)

	for step := 0; step < 40; step++ {
		ls.mu.Lock()
		msgs := trimHistory(ls.history)
		ls.mu.Unlock()
		key := NewID("stream")
		reply, err := chatCompletion(ctx, settings, msgs, tools, func(part string) { m.appendDelta(ls, key, "assistant", part) })
		m.finishBlock(ls, key, "")
		if err != nil {
			return err
		}
		ls.mu.Lock()
		ls.history = append(ls.history, reply)
		ls.mu.Unlock()
		calls, _ := reply["tool_calls"].([]any)
		if len(calls) == 0 {
			return nil
		}
		for _, c := range calls {
			cm, _ := c.(map[string]any)
			fn, _ := cm["function"].(map[string]any)
			callID := aStr(cm, "id")
			name := aStr(fn, "name")
			var args map[string]any
			_ = json.Unmarshal([]byte(aStr(fn, "arguments")), &args)
			if args == nil {
				args = map[string]any{}
			}
			showCard := !(name == "ph_ask" || name == "ph_request_server" || name == "ph_auth_link")
			itemID := "tool-" + callID
			if showCard {
				m.pushItem(ls, ChatItem{ID: itemID, Role: "tool", Tool: &ToolCallInfo{CallID: callID, Name: name, Args: args, Status: "running"}})
			}
			var out string
			var terr error
			if name == "bash" {
				terr = m.approve(ctx, ls, name, args, "本机 · "+workspace+"\n"+aStr(args, "command"))
			}
			if terr != nil {
				out = "错误：" + terr.Error()
			} else if name == "bash" {
				res, err := RunLocalIn(ctx, workspace, aStr(args, "command"), time.Duration(aNum(args, "timeout_sec", 120))*time.Second)
				out = fmt.Sprintf("exit=%d\n%s", res.ExitCode, truncate(res.Stdout, 20000))
				if strings.TrimSpace(res.Stderr) != "" {
					out += "\n[stderr]\n" + truncate(res.Stderr, 6000)
				}
				if err != nil {
					out += "\n[error] " + err.Error()
					terr = err
				}
			} else {
				out, terr = m.ExecTool(ctx, ls, name, args)
				if terr != nil {
					out = "错误：" + terr.Error()
				}
			}
			out = m.redact(out)
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if showCard {
				status := "done"
				if terr != nil {
					status = "error"
				}
				m.pushItem(ls, ChatItem{ID: itemID, Role: "tool", Tool: &ToolCallInfo{CallID: callID, Name: name, Args: args, Result: toolTranscript(name, out), IsError: terr != nil, Status: status}})
			}
			ls.mu.Lock()
			ls.history = append(ls.history, map[string]any{"role": "tool", "tool_call_id": callID, "content": truncate(out, 24000)})
			ls.mu.Unlock()
		}
	}
	return errors.New("已达到单次对话的最大步数，请继续告诉我下一步")
}

// trimHistory keeps the system prompt plus the most recent messages, never
// starting the tail on an orphaned tool result.
func trimHistory(h []map[string]any) []map[string]any {
	if len(h) <= 60 {
		return append([]map[string]any(nil), h...)
	}
	tail := h[len(h)-59:]
	for len(tail) > 0 && tail[0]["role"] == "tool" {
		tail = tail[1:]
	}
	return append([]map[string]any{h[0]}, tail...)
}

func chatCompletion(ctx context.Context, settings Settings, msgs []map[string]any, tools []map[string]any, emit func(string)) (map[string]any, error) {
	body := map[string]any{"model": settings.Model, "messages": msgs, "tools": tools, "temperature": 0.3, "stream": true}
	b, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, "POST", strings.TrimRight(settings.ModelBaseURL, "/")+"/chat/completions", bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+settings.ModelAPIKey)
	client := &http.Client{Timeout: 5 * time.Minute}
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			req, _ = http.NewRequestWithContext(ctx, "POST", strings.TrimRight(settings.ModelBaseURL, "/")+"/chat/completions", bytes.NewReader(b))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("Authorization", "Bearer "+settings.ModelAPIKey)
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(time.Duration(attempt*2) * time.Second):
			}
		}
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		if resp.StatusCode == 200 && strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream") {
			defer resp.Body.Close()
			return readCompletion(resp.Body, emit)
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 16*1024*1024))
		if (resp.StatusCode == 400 || resp.StatusCode == 422) && body["stream"] == true && strings.Contains(strings.ToLower(string(data)), "stream") {
			resp.Body.Close()
			body["stream"] = false
			b, _ = json.Marshal(body)
			lastErr = errors.New("模型不支持流式回复")
			continue
		}
		resp.Body.Close()
		if resp.StatusCode == 429 || resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("模型接口 HTTP %d: %s", resp.StatusCode, truncate(string(data), 300))
			continue
		}
		if resp.StatusCode >= 300 {
			return nil, fmt.Errorf("模型接口 HTTP %d: %s", resp.StatusCode, truncate(string(data), 500))
		}
		var out struct {
			Choices []struct {
				Message map[string]any `json:"message"`
			} `json:"choices"`
		}
		if err := json.Unmarshal(data, &out); err != nil || len(out.Choices) == 0 {
			return nil, fmt.Errorf("模型返回无法解析: %s", truncate(string(data), 300))
		}
		msg := out.Choices[0].Message
		if content, ok := msg["content"].(string); ok {
			emit(content)
		}
		reply := map[string]any{"role": "assistant", "content": msg["content"]}
		if reply["content"] == nil {
			reply["content"] = ""
		}
		if tc, ok := msg["tool_calls"].([]any); ok && len(tc) > 0 {
			reply["tool_calls"] = tc
		}
		return reply, nil
	}
	return nil, lastErr
}

// RunLocalIn runs a command in a working directory.
func RunLocalIn(ctx context.Context, dir, cmd string, timeout time.Duration) (ExecResult, error) {
	return RunLocal(ctx, "cd "+shellQuote(dir)+" && "+cmd, timeout, nil)
}

// DiscoverModels lists models from an OpenAI-compatible /models endpoint.
func DiscoverModels(ctx context.Context, baseURL, apiKey string) ([]string, error) {
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		return nil, errors.New("请填写 Base URL")
	}
	candidates := []string{base + "/models"}
	if !strings.HasSuffix(base, "/v1") {
		candidates = append(candidates, base+"/v1/models")
	}
	client := &http.Client{Timeout: 20 * time.Second}
	var lastErr error
	for _, u := range candidates {
		req, err := http.NewRequestWithContext(ctx, "GET", u, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+apiKey)
		req.Header.Set("x-api-key", apiKey)
		resp, err := client.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		data, _ := io.ReadAll(io.LimitReader(resp.Body, 8*1024*1024))
		resp.Body.Close()
		if resp.StatusCode >= 300 {
			lastErr = fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(data), 300))
			continue
		}
		var out struct {
			Data []struct {
				ID string `json:"id"`
			} `json:"data"`
			Models []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"models"`
		}
		if err := json.Unmarshal(data, &out); err != nil {
			lastErr = fmt.Errorf("返回不是模型列表: %s", truncate(string(data), 200))
			continue
		}
		var ids []string
		for _, d := range out.Data {
			if d.ID != "" {
				ids = append(ids, d.ID)
			}
		}
		for _, d := range out.Models {
			id := orDefault(d.ID, strings.TrimPrefix(d.Name, "models/"))
			if id != "" && !contains(ids, id) {
				ids = append(ids, id)
			}
		}
		if len(ids) == 0 {
			lastErr = errors.New("接口没有返回任何模型，可以手动填写模型 ID")
			continue
		}
		if u != base+"/models" {
			ids = append([]string{"__base__:" + base + "/v1"}, ids...)
		}
		return ids, nil
	}
	return nil, lastErr
}

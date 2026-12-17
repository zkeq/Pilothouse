package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

type geminiCall struct {
	ID   string          `json:"id,omitempty"`
	Name string          `json:"name"`
	Args json.RawMessage `json:"args"`
}

type geminiPart struct {
	Text      string      `json:"text,omitempty"`
	Thought   bool        `json:"thought,omitempty"`
	Signature string      `json:"thoughtSignature,omitempty"`
	Call      *geminiCall `json:"functionCall,omitempty"`
}

// Preserve native parts, including thought signatures, across tool turns.
// Some Gemini endpoints omit function call IDs, so correlate results locally.
func geminiRequest(history, tools []map[string]any) map[string]any {
	body := map[string]any{}
	var contents, results []map[string]any
	var pending map[string]*geminiCall
	flush := func() {
		if len(results) > 0 {
			contents = append(contents, map[string]any{"role": "user", "parts": results})
			results = nil
		}
	}
	for _, msg := range history {
		if msg["role"] == "tool" {
			call := pending[aStr(msg, "tool_call_id")]
			if call == nil {
				continue
			}
			res := map[string]any{"name": call.Name, "response": map[string]any{"output": msg["content"]}}
			if call.ID != "" {
				res["id"] = call.ID
			}
			results = append(results, map[string]any{"functionResponse": res})
			continue
		}
		flush()
		switch msg["role"] {
		case "system":
			body["systemInstruction"] = map[string]any{"parts": []any{map[string]any{"text": msg["content"]}}}
		case "user":
			contents = append(contents, map[string]any{"role": "user", "parts": []any{map[string]any{"text": msg["content"]}}})
		case "assistant":
			pending, _ = msg["geminiCalls"].(map[string]*geminiCall)
			contents = append(contents, map[string]any{"role": "model", "parts": msg["geminiParts"]})
		}
	}
	flush()
	body["contents"] = contents
	var defs []map[string]any
	for _, tool := range tools {
		fn, _ := tool["function"].(map[string]any)
		defs = append(defs, map[string]any{"name": fn["name"], "description": fn["description"], "parametersJsonSchema": fn["parameters"]})
	}
	if len(defs) > 0 {
		body["tools"] = []any{map[string]any{"functionDeclarations": defs}}
	}
	return body
}

func readGemini(r io.Reader, stream bool, emit func(string)) (map[string]any, error) {
	var text strings.Builder
	var parts []geminiPart
	var calls []any
	pending := map[string]*geminiCall{}
	finished := false
	for raw, err := range modelEvents(r, stream) {
		if err != nil {
			return nil, err
		}
		var ev struct {
			Error          *struct{ Message string }
			PromptFeedback struct{ BlockReason string }
			Candidates     []struct {
				Index        int
				Content      struct{ Parts []geminiPart }
				FinishReason string
			}
		}
		if err := json.Unmarshal(raw, &ev); err != nil {
			return nil, err
		}
		if ev.Error != nil {
			return nil, errors.New(ev.Error.Message)
		}
		if ev.PromptFeedback.BlockReason != "" {
			return nil, fmt.Errorf("模型拒绝请求 (%s)", ev.PromptFeedback.BlockReason)
		}
		for _, candidate := range ev.Candidates {
			if candidate.Index != 0 {
				continue
			}
			for _, p := range candidate.Content.Parts {
				if p.Text != "" && !p.Thought {
					text.WriteString(p.Text)
					emit(p.Text)
				}
				if fn := p.Call; fn != nil {
					id := fn.ID
					if id == "" {
						id = NewID("call")
					}
					if len(fn.Args) == 0 {
						fn.Args = json.RawMessage("{}")
					}
					call, err := modelToolCall(id, fn.Name, string(fn.Args))
					if err != nil {
						return nil, err
					}
					calls = append(calls, call)
					pending[id] = fn
				}
				parts = append(parts, p)
			}
			switch candidate.FinishReason {
			case "STOP":
				finished = true
			case "", "FINISH_REASON_UNSPECIFIED":
			default:
				return nil, fmt.Errorf("模型回复未完成 (%s)，未执行工具调用", candidate.FinishReason)
			}
		}
	}
	if stream && !finished {
		return nil, errors.New("模型流式回复不完整，未执行工具调用")
	}
	if text.Len() == 0 && len(calls) == 0 {
		return nil, errors.New("模型没有返回文本或工具调用，请检查协议和模型 ID")
	}
	return map[string]any{"role": "assistant", "content": text.String(), "tool_calls": calls, "geminiParts": parts, "geminiCalls": pending}, nil
}

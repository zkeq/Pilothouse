package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

// Keep native response items in memory so the next request can replay tool
// calls and encrypted reasoning without requiring server-side storage.
func responsesRequest(model string, history, tools []map[string]any) map[string]any {
	body := map[string]any{"model": model, "stream": true, "store": false, "include": []string{"reasoning.encrypted_content"}}
	var input []map[string]any
	for _, msg := range history {
		switch msg["role"] {
		case "system":
			body["instructions"] = msg["content"]
		case "tool":
			input = append(input, map[string]any{"type": "function_call_output", "call_id": msg["tool_call_id"], "output": msg["content"]})
		case "assistant":
			if items, ok := msg["responseItems"].([]map[string]any); ok && len(items) > 0 {
				input = append(input, items...)
			} else {
				input = append(input, map[string]any{"role": "assistant", "content": msg["content"]})
			}
		case "user":
			input = append(input, msg)
		}
	}
	body["input"] = input
	var defs []map[string]any
	for _, tool := range tools {
		fn, _ := tool["function"].(map[string]any)
		defs = append(defs, map[string]any{"type": "function", "name": fn["name"], "description": fn["description"], "parameters": fn["parameters"], "strict": false})
	}
	if len(defs) > 0 {
		body["tools"] = defs
	}
	return body
}

type responseBody struct {
	Status string
	Output []map[string]any
	Error  *struct{ Message string }
}

func readResponses(r io.Reader, stream bool, emit func(string)) (map[string]any, error) {
	var text strings.Builder
	var doneItems []map[string]any
	for raw, err := range modelEvents(r, stream) {
		if err != nil {
			return nil, err
		}
		var result responseBody
		if stream {
			var ev struct {
				Type, Message string
				Delta         json.RawMessage
				Item          map[string]any
				Response      responseBody
			}
			if err := json.Unmarshal(raw, &ev); err != nil {
				return nil, err
			}
			switch ev.Type {
			case "response.output_text.delta", "response.refusal.delta":
				var delta string
				if err := json.Unmarshal(ev.Delta, &delta); err != nil {
					return nil, err
				}
				text.WriteString(delta)
				emit(delta)
				continue
			case "response.output_item.done":
				doneItems = append(doneItems, ev.Item)
				continue
			case "error":
				return nil, errors.New(orDefault(ev.Message, "模型接口返回错误"))
			case "response.failed", "response.incomplete":
				if ev.Response.Error != nil {
					return nil, errors.New(ev.Response.Error.Message)
				}
				return nil, errors.New("模型回复未完成，未执行工具调用")
			case "response.completed":
				result = ev.Response
				if len(result.Output) == 0 {
					result.Output = doneItems
				}
			default:
				continue
			}
		} else if err := json.Unmarshal(raw, &result); err != nil {
			return nil, err
		}
		if result.Error != nil {
			return nil, errors.New(result.Error.Message)
		}
		if result.Status != "" && result.Status != "completed" {
			return nil, fmt.Errorf("模型回复未完成 (%s)", result.Status)
		}
		var calls []any
		var content strings.Builder
		for _, item := range result.Output {
			switch item["type"] {
			case "function_call":
				call, err := modelToolCall(aStr(item, "call_id"), aStr(item, "name"), aStr(item, "arguments"))
				if err != nil {
					return nil, err
				}
				calls = append(calls, call)
			case "message":
				parts, _ := item["content"].([]any)
				for _, part := range parts {
					p, _ := part.(map[string]any)
					t, _ := p["text"].(string)
					if p["type"] == "refusal" {
						t, _ = p["refusal"].(string)
					}
					content.WriteString(t)
				}
			}
		}
		if text.Len() == 0 && content.Len() > 0 {
			text.WriteString(content.String())
			emit(text.String())
		}
		if text.Len() == 0 && len(calls) == 0 {
			return nil, errors.New("模型没有返回文本或工具调用，请检查协议和模型 ID")
		}
		return map[string]any{"role": "assistant", "content": text.String(), "tool_calls": calls, "responseItems": result.Output}, nil
	}
	return nil, errors.New("模型流式回复不完整，未执行工具调用")
}

package app

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
)

// The builtin loop stores a single history format. Convert only at the wire
// boundary, including grouping concurrent tool results in one user message.
func anthropicRequest(model string, history, tools []map[string]any) map[string]any {
	body := map[string]any{"model": model, "max_tokens": 4096, "stream": true}
	var messages []map[string]any
	var results []map[string]any
	flush := func() {
		if len(results) > 0 {
			messages = append(messages, map[string]any{"role": "user", "content": results})
			results = nil
		}
	}
	for _, msg := range history {
		text, _ := msg["content"].(string)
		if msg["role"] == "tool" {
			results = append(results, map[string]any{"type": "tool_result", "tool_use_id": msg["tool_call_id"], "content": text})
			continue
		}
		flush()
		switch msg["role"] {
		case "system":
			body["system"] = text
		case "user":
			messages = append(messages, msg)
		case "assistant":
			var blocks []map[string]any
			if text != "" {
				blocks = append(blocks, map[string]any{"type": "text", "text": text})
			}
			calls, _ := msg["tool_calls"].([]any)
			for _, raw := range calls {
				call, _ := raw.(map[string]any)
				fn, _ := call["function"].(map[string]any)
				blocks = append(blocks, map[string]any{"type": "tool_use", "id": call["id"], "name": fn["name"], "input": json.RawMessage(aStr(fn, "arguments"))})
			}
			if len(blocks) > 0 {
				messages = append(messages, map[string]any{"role": "assistant", "content": blocks})
			}
		}
	}
	flush()
	body["messages"] = messages
	var defs []map[string]any
	for _, tool := range tools {
		fn, _ := tool["function"].(map[string]any)
		defs = append(defs, map[string]any{"name": fn["name"], "description": fn["description"], "input_schema": fn["parameters"]})
	}
	if len(defs) > 0 {
		body["tools"] = defs
	}
	return body
}

type anthropicBlock struct {
	Type, Text, ID, Name string
	Input                json.RawMessage
}

type anthropicMessage struct {
	Content    []anthropicBlock
	StopReason string `json:"stop_reason"`
}

func (msg anthropicMessage) reply() (map[string]any, error) {
	if msg.StopReason == "max_tokens" || msg.StopReason == "model_context_window_exceeded" {
		return nil, errors.New("模型输出被截断，未执行未完成的操作")
	}
	var calls []any
	var text strings.Builder
	for _, block := range msg.Content {
		switch block.Type {
		case "text":
			text.WriteString(block.Text)
		case "tool_use":
			call, err := modelToolCall(block.ID, block.Name, string(block.Input))
			if err != nil {
				return nil, err
			}
			calls = append(calls, call)
		}
	}
	if len(calls) == 0 && text.Len() == 0 {
		return nil, errors.New("模型没有返回文本或工具调用，请检查协议和模型 ID")
	}
	reply := map[string]any{"role": "assistant", "content": text.String()}
	if len(calls) > 0 {
		reply["tool_calls"] = calls
	}
	return reply, nil
}

func readAnthropicMessage(data []byte, emit func(string)) (map[string]any, error) {
	var msg anthropicMessage
	if err := json.Unmarshal(data, &msg); err != nil {
		return nil, fmt.Errorf("无法解析模型回复: %w", err)
	}
	for _, block := range msg.Content {
		if block.Type == "text" {
			emit(block.Text)
		}
	}
	return msg.reply()
}

func readAnthropicStream(r io.Reader, emit func(string)) (map[string]any, error) {
	var msg anthropicMessage
	var active *anthropicBlock
	var text, args strings.Builder
	incomplete := errors.New("模型流式回复不完整，未执行工具调用")
	for data, err := range modelEvents(r, true) {
		if err != nil {
			return nil, err
		}
		var event struct {
			Type  string
			Index int
			Block anthropicBlock `json:"content_block"`
			Delta struct {
				Type, Text string
				Partial    string `json:"partial_json"`
				StopReason string `json:"stop_reason"`
			}
			Error struct{ Message string }
		}
		if err := json.Unmarshal(data, &event); err != nil {
			return nil, fmt.Errorf("无法解析流式回复: %w", err)
		}
		switch event.Type {
		case "error":
			return nil, errors.New(event.Error.Message)
		case "content_block_start":
			if active != nil || event.Index != len(msg.Content) {
				return nil, incomplete
			}
			active = &event.Block
			if active.Type == "text" && active.Text != "" {
				text.WriteString(active.Text)
				emit(active.Text)
			}
		case "content_block_delta":
			if active == nil || event.Index != len(msg.Content) {
				return nil, incomplete
			}
			switch event.Delta.Type {
			case "text_delta":
				text.WriteString(event.Delta.Text)
				emit(event.Delta.Text)
			case "input_json_delta":
				args.WriteString(event.Delta.Partial)
			}
		case "content_block_stop":
			if active == nil || event.Index != len(msg.Content) {
				return nil, incomplete
			}
			active.Text = text.String()
			if args.Len() > 0 {
				active.Input = json.RawMessage(args.String())
			}
			msg.Content = append(msg.Content, *active)
			text.Reset()
			args.Reset()
			active = nil
		case "message_delta":
			if event.Delta.StopReason != "" {
				msg.StopReason = event.Delta.StopReason
			}
		case "message_stop":
			if active != nil {
				return nil, incomplete
			}
			return msg.reply()
		}
	}
	return nil, incomplete
}

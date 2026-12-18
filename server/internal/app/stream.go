package app

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"iter"
	"sort"
	"strings"
	"time"
	"unicode/utf16"
)

// modelEvents yields either one JSON body or each SSE data record. The
// protocol reader still checks its own final event before returning calls.
func modelEvents(r io.Reader, stream bool) iter.Seq2[[]byte, error] {
	return func(yield func([]byte, error) bool) {
		r = io.LimitReader(r, 16<<20)
		if !stream {
			yield(io.ReadAll(r))
			return
		}
		sc := bufio.NewScanner(r)
		sc.Buffer(make([]byte, 8192), 4<<20)
		for sc.Scan() {
			raw, ok := strings.CutPrefix(strings.TrimSpace(sc.Text()), "data:")
			raw = strings.TrimSpace(raw)
			if !ok || raw == "" {
				continue
			}
			if raw == "[DONE]" || !yield([]byte(raw), nil) {
				return
			}
		}
		if err := sc.Err(); err != nil {
			yield(nil, err)
		}
	}
}

func modelToolCall(id, name, args string) (map[string]any, error) {
	var input map[string]any
	if id == "" || name == "" || json.Unmarshal([]byte(args), &input) != nil || input == nil {
		return nil, errors.New("模型返回了不完整的工具调用")
	}
	return map[string]any{"type": "function", "id": id, "function": map[string]any{"name": name, "arguments": args}}, nil
}

// OpenAI-compatible SSE may interleave fragments for several function calls.
// Never execute a partial call if the upstream connection breaks.
func readCompletion(r io.Reader, emit func(string)) (map[string]any, error) {
	type call struct {
		ID       string
		Function struct{ Name, Arguments string }
	}
	type fragment struct {
		Index    int                              `json:"index"`
		ID       string                           `json:"id"`
		Function struct{ Name, Arguments string } `json:"function"`
	}
	calls := map[int]*call{}
	var text strings.Builder
	sc := bufio.NewScanner(io.LimitReader(r, 16<<20))
	sc.Buffer(make([]byte, 8192), 4<<20)
	finished := false
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "[DONE]" {
			finished = true
			break
		}
		if data == "" {
			continue
		}
		var event struct {
			Error   *struct{ Message string } `json:"error"`
			Choices []struct {
				Index  int
				Finish string `json:"finish_reason"`
				Delta  struct {
					Content string
					Calls   []fragment `json:"tool_calls"`
				}
			}
		}
		if err := json.Unmarshal([]byte(data), &event); err != nil {
			return nil, fmt.Errorf("无法解析流式回复: %w", err)
		}
		if event.Error != nil {
			return nil, errors.New(event.Error.Message)
		}
		for _, c := range event.Choices {
			if c.Index != 0 {
				continue
			}
			if c.Delta.Content != "" {
				text.WriteString(c.Delta.Content)
				emit(c.Delta.Content)
			}
			for _, d := range c.Delta.Calls {
				x := calls[d.Index]
				if x == nil {
					x = &call{}
					calls[d.Index] = x
				}
				if d.ID != "" {
					x.ID = d.ID
				}
				x.Function.Name += d.Function.Name
				x.Function.Arguments += d.Function.Arguments
			}
			if c.Finish != "" {
				if c.Finish == "length" || c.Finish == "content_filter" {
					return nil, errors.New("模型输出被截断，未执行未完成的操作")
				}
				finished = true
			}
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if !finished {
		return nil, errors.New("模型流式连接中断，已保留收到的内容")
	}
	reply := map[string]any{"role": "assistant", "content": text.String()}
	if len(calls) > 0 {
		list := make([]any, len(calls))
		for i := range list {
			x := calls[i]
			if x == nil || x.ID == "" || x.Function.Name == "" {
				return nil, errors.New("模型返回了不完整的工具调用")
			}
			if x.Function.Arguments == "" {
				x.Function.Arguments = "{}"
			}
			if !json.Valid([]byte(x.Function.Arguments)) {
				return nil, errors.New("模型返回了不完整的工具参数")
			}
			list[i] = map[string]any{"id": x.ID, "type": "function", "function": map[string]any{"name": x.Function.Name, "arguments": x.Function.Arguments}}
		}
		reply["tool_calls"] = list
	}
	return reply, nil
}

// UTF-16 positions allow the browser to merge a reconnect snapshot with
// overlapping frames without appending a delta twice.
func (m *AgentManager) appendDelta(ls *liveSession, key, role, delta string) {
	if delta == "" {
		return
	}
	ls.mu.Lock()
	defer ls.mu.Unlock()
	it := ls.streaming[key]
	if it == nil {
		it = &ChatItem{ID: NewID("itm"), Role: role, At: time.Now()}
		ls.streaming[key] = it
		m.app.Hub().Publish(m.topic(ls.id), Event{Type: "item", Data: *it})
	}
	offset := it.position
	for _, r := range delta {
		it.position += utf16.RuneLen(r)
	}
	it.Text += delta
	m.app.Hub().Publish(m.topic(ls.id), Event{Type: "delta", Data: map[string]any{"id": it.ID, "text": delta, "offset": offset, "role": role, "at": it.At}})
}

func (m *AgentManager) finishBlock(ls *liveSession, key, final string) {
	ls.mu.Lock()
	it := ls.streaming[key]
	delete(ls.streaming, key)
	ls.mu.Unlock()
	if it == nil {
		return
	}
	if final != "" {
		it.Text = final
	}
	if strings.TrimSpace(it.Text) != "" {
		m.pushItem(ls, *it)
	}
}

func (m *AgentManager) liveSnapshot(s *AgentSession) bool {
	m.mu.Lock()
	ls := m.live[s.ID]
	m.mu.Unlock()
	if ls == nil {
		return false
	}
	ls.mu.Lock()
	defer ls.mu.Unlock()
	if len(ls.streaming) > 0 {
		for _, item := range ls.streaming {
			s.Items = append(s.Items, *item)
		}
		sort.SliceStable(s.Items, func(i, j int) bool { return s.Items[i].At.Before(s.Items[j].At) })
	}
	return ls.busy
}

func toolTranscript(name, out string) string {
	if (name == "ph_server_discover" || name == "ph_delivery" && strings.Contains(out, `"ticketId"`)) && len(out) <= 256<<10 {
		return out
	}
	return truncate(out, 6000)
}

func (m *AgentManager) toolProgress(ls *liveSession, ev map[string]any) {
	id := "tool-" + aStr(ev, "toolCallId")
	output := resultText(ev["partialResult"])
	if output == "" {
		output = resultText(ev["result"])
	}
	if output == "" {
		output = aStr(ev, "delta")
	}
	if output == "" {
		return
	}
	output = m.redact(truncate(output, 6000))
	m.app.Hub().Publish(m.topic(ls.id), Event{Type: "tool_progress", Data: map[string]string{"id": id, "text": output}})
}

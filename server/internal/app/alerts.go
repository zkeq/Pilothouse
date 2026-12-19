package app

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

type AlertEngine struct {
	app    *App
	client *http.Client
}

func NewAlertEngine(a *App) *AlertEngine {
	return &AlertEngine{app: a, client: &http.Client{Timeout: 15 * time.Second}}
}

var severityRank = map[string]int{"info": 0, "warning": 1, "critical": 2}

// Fire opens (or bumps) an alert for a source and notifies channels on first fire.
func (e *AlertEngine) Fire(projectID, source, severity, title, message string) {
	e.fire(projectID, source, severity, title, message, nil)
}

func (e *AlertEngine) fire(projectID, source, severity, title, message string, failures []time.Time) {
	if severity == "" {
		severity = "warning"
	}
	var notify bool
	var alert Alert
	now := time.Now()
	_ = e.app.Store.Write(func(st *State) error {
		for _, a := range st.Alerts {
			if a.Source == source && a.Status != "resolved" {
				a.Count++
				a.UpdatedAt = now
				a.Message = message
				alert = *a
				return nil
			}
		}
		a := &Alert{ID: NewID("alt"), ProjectID: projectID, Source: source, Severity: severity, Title: title,
			Message: message, Status: "firing", Count: 1, CreatedAt: now, UpdatedAt: now, FailedProbes: failures}
		st.Alerts = append(st.Alerts, a)
		if len(st.Alerts) > 1000 {
			st.Alerts = st.Alerts[len(st.Alerts)-800:]
		}
		alert = *a
		notify = true
		return nil
	})
	e.app.Hub().Publish("global", Event{Type: "alert", Data: alert})
	if notify {
		e.app.Store.Log(projectID, "alert", fmt.Sprintf("告警：%s — %s", title, message))
		go e.notify(projectID, severity, "🔴 "+title, message, &alert)
	}
}

// Resolve closes the open alert for a source, if any.
func (e *AlertEngine) Resolve(source string) {
	var resolved *Alert
	now := time.Now()
	_ = e.app.Store.Write(func(st *State) error {
		for _, a := range st.Alerts {
			if a.Source == source && a.Status != "resolved" {
				a.Status = "resolved"
				a.ResolvedAt = &now
				a.UpdatedAt = now
				c := *a
				resolved = &c
			}
		}
		return nil
	})
	if resolved != nil {
		e.app.Hub().Publish("global", Event{Type: "alert", Data: *resolved})
		e.app.Store.Log(resolved.ProjectID, "alert", "已恢复："+resolved.Title)
		if resolved.Severity != "info" {
			go e.notify(resolved.ProjectID, "info", "🟢 已恢复："+resolved.Title, fmt.Sprintf("持续 %s", now.Sub(resolved.CreatedAt).Round(time.Second)), resolved)
		}
	}
}

func compare(v float64, op string, th float64) bool {
	switch op {
	case ">":
		return v > th
	case ">=":
		return v >= th
	case "<":
		return v < th
	case "<=":
		return v <= th
	case "==":
		return v == th
	case "!=":
		return v != th
	}
	return false
}

// EvaluateRules checks threshold rules against freshly sampled values.
func (e *AlertEngine) EvaluateRules(projectID string, values map[string]float64) {
	type hit struct {
		rule   AlertRule
		value  float64
		firing bool
	}
	var hits []hit
	_ = e.app.Store.Write(func(st *State) error {
		for _, r := range st.Rules {
			if !r.Enabled || r.ProjectID != projectID {
				continue
			}
			v, ok := values[r.Metric]
			if !ok {
				continue
			}
			if compare(v, r.Op, r.Threshold) {
				r.breaches++
				need := r.For
				if need <= 0 {
					need = 1
				}
				if r.breaches >= need {
					hits = append(hits, hit{rule: *r, value: v, firing: true})
				}
			} else {
				if r.breaches > 0 {
					hits = append(hits, hit{rule: *r, value: v, firing: false})
				}
				r.breaches = 0
			}
		}
		return nil
	})
	for _, h := range hits {
		src := "rule:" + h.rule.ID
		if h.firing {
			e.Fire(projectID, src, h.rule.Severity, h.rule.Name,
				fmt.Sprintf("%s = %s（阈值 %s %s）", h.rule.Metric, fmtNum(h.value), h.rule.Op, fmtNum(h.rule.Threshold)))
		} else {
			e.Resolve(src)
		}
	}
}

func fmtNum(v float64) string {
	if v == float64(int64(v)) {
		return fmt.Sprintf("%d", int64(v))
	}
	return fmt.Sprintf("%.2f", v)
}

// Notify pushes a message to every enabled channel whose severity floor allows it.
func (e *AlertEngine) Notify(projectID, severity, title, message string) (sent, failed int) {
	return e.notify(projectID, severity, title, message, nil)
}

func (e *AlertEngine) notify(projectID, severity, title, message string, alert *Alert) (sent, failed int) {
	var chans []Channel
	projectName := ""
	e.app.Store.Read(func(st *State) {
		for _, c := range st.Channels {
			if c.Enabled && (c.ProjectID == "" || c.ProjectID == projectID) && severityRank[severity] >= severityRank[orDefault(c.MinSeverity, "warning")] {
				cc := *c
				cc.Config = copyMap(c.Config)
				cc.Secrets = copyMap(c.Secrets)
				chans = append(chans, cc)
			}
		}
		if p := findProject(st, projectID); p != nil {
			projectName = p.Name
		}
	})
	event := notification{ProjectID: projectID, Project: projectName, Severity: severity, Title: title, Message: message, At: time.Now().Unix()}
	if alert != nil {
		event.Phase = alert.Status
		event.Attempts = len(alert.FailedProbes)
	}
	var records []AlertDelivery
	for _, c := range chans {
		result, err := e.deliver(context.Background(), c, event, false)
		status := "skipped"
		if err != nil {
			failed++
			status = "unconfirmed"
			log.Printf("notify %s: delivery failed", c.ID)
		} else if result.Sent {
			sent++
			status = "accepted"
		}
		if alert != nil {
			records = append(records, AlertDelivery{At: time.Now(), Channel: c.Name, Phase: event.Phase, Status: status, MessageID: result.messageID})
		}
	}
	if alert != nil {
		if len(records) == 0 {
			records = []AlertDelivery{{At: time.Now(), Phase: event.Phase, Status: "filtered"}}
		}
		_ = e.app.Store.Write(func(st *State) error {
			for _, a := range st.Alerts {
				if a.ID == alert.ID {
					// Existing SSE and HTTP snapshots may still reference the old slice.
					a.Deliveries = slices.Concat(a.Deliveries, records)
					break
				}
			}
			return nil
		})
		e.app.Store.Changed("alerts", projectID)
	}
	return
}

func (e *AlertEngine) deliver(ctx context.Context, c Channel, event notification, preview bool) (channelResult, error) {
	var result channelResult
	var err error
	if c.Type == "script" {
		result, err = deliverScript(ctx, scriptClient, c, event, preview)
	} else if preview {
		result.Preview = true
	} else {
		title := event.Title
		if event.Project != "" {
			title = "[" + event.Project + "] " + title
		}
		err = e.Send(c, title, event.Message)
		result.Sent = err == nil
	}
	if !preview && !result.Skipped {
		now := time.Now()
		id := c.ID
		_ = e.app.Store.Write(func(st *State) error {
			for _, x := range st.Channels {
				if x.ID == id {
					if err != nil {
						x.LastError = err.Error()
					} else {
						x.LastError = ""
						x.LastSentAt = &now
					}
				}
			}
			return nil
		})
	}
	return result, err
}

func orDefault(s, d string) string {
	if s == "" {
		return d
	}
	return s
}

func (e *AlertEngine) postJSON(u string, body any, headers map[string]string) error {
	b, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", u, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	return e.do(req)
}

func (e *AlertEngine) do(req *http.Request) error {
	resp, err := e.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, truncate(string(data), 200))
	}
	// Chinese IM bots return 200 with an error code in the body.
	var r map[string]any
	if json.Unmarshal(data, &r) == nil {
		for _, k := range []string{"errcode", "code", "StatusCode"} {
			if v, ok := r[k].(float64); ok && v != 0 && v != 200 {
				return fmt.Errorf("%s=%v: %v", k, v, firstNonNil(r["errmsg"], r["msg"], r["message"]))
			}
		}
	}
	return nil
}

func firstNonNil(v ...any) any {
	for _, x := range v {
		if x != nil {
			return x
		}
	}
	return ""
}

// Send delivers one message to one channel.
func (e *AlertEngine) Send(c Channel, title, message string) error {
	cfg := c.Config
	switch c.Type {
	case "bark":
		server := strings.TrimRight(orDefault(cfg["server"], "https://api.day.app"), "/")
		body := map[string]any{"device_key": cfg["key"], "title": title, "body": message, "group": "Pilothouse"}
		if strings.Contains(title, "🔴") {
			body["level"] = "timeSensitive"
			body["sound"] = orDefault(cfg["sound"], "alarm")
		}
		return e.postJSON(server+"/push", body, nil)
	case "ntfy":
		server := strings.TrimRight(orDefault(cfg["server"], "https://ntfy.sh"), "/")
		req, err := http.NewRequest("POST", server+"/"+url.PathEscape(cfg["topic"]), strings.NewReader(message))
		if err != nil {
			return err
		}
		req.Header.Set("Title", title)
		if strings.Contains(title, "🔴") {
			req.Header.Set("Priority", "high")
		}
		if cfg["token"] != "" {
			req.Header.Set("Authorization", "Bearer "+cfg["token"])
		}
		return e.do(req)
	case "telegram":
		api := strings.TrimRight(orDefault(cfg["apiBase"], "https://api.telegram.org"), "/")
		return e.postJSON(api+"/bot"+cfg["botToken"]+"/sendMessage", map[string]any{"chat_id": cfg["chatId"], "text": title + "\n" + message}, nil)
	case "feishu":
		return e.postJSON(cfg["webhook"], map[string]any{"msg_type": "text", "content": map[string]string{"text": title + "\n" + message}}, nil)
	case "dingtalk":
		return e.postJSON(cfg["webhook"], map[string]any{"msgtype": "text", "text": map[string]string{"content": title + "\n" + message}}, nil)
	case "wecom":
		return e.postJSON(cfg["webhook"], map[string]any{"msgtype": "text", "text": map[string]string{"content": title + "\n" + message}}, nil)
	case "serverchan":
		form := url.Values{"title": {title}, "desp": {message}}
		req, err := http.NewRequest("POST", "https://sctapi.ftqq.com/"+cfg["sendKey"]+".send", strings.NewReader(form.Encode()))
		if err != nil {
			return err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		return e.do(req)
	case "pushplus":
		return e.postJSON("https://www.pushplus.plus/send", map[string]any{"token": cfg["token"], "title": title, "content": message, "template": "txt"}, nil)
	case "webhook":
		headers := map[string]string{}
		if cfg["authorization"] != "" {
			headers["Authorization"] = cfg["authorization"]
		}
		return e.postJSON(cfg["url"], map[string]any{"title": title, "message": message, "source": "pilothouse", "at": time.Now()}, headers)
	}
	return fmt.Errorf("未知通知类型 %s", c.Type)
}

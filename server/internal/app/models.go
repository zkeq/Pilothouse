package app

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var modelAPIs = map[string]string{
	"openai":    "openai-completions",
	"responses": "openai-responses",
	"anthropic": "anthropic-messages",
	"gemini":    "google-generative-ai",
}

func validModelProtocol(protocol string) bool {
	return modelAPIs[protocol] != ""
}

func cleanModelBase(base string) string {
	return strings.TrimRight(strings.TrimSpace(base), "/")
}

func sameModelEndpoint(a, b string) bool {
	// Discovery can resolve a base URL to its versioned path.
	return strings.TrimSuffix(cleanModelBase(a), "/v1") == strings.TrimSuffix(cleanModelBase(b), "/v1")
}

func anthropicBase(base string) string {
	return strings.TrimSuffix(cleanModelBase(base), "/v1") + "/v1"
}

func geminiBase(base string) string {
	base = cleanModelBase(base)
	if strings.HasSuffix(base, "/v1beta") || strings.HasSuffix(base, "/v1") || strings.HasSuffix(base, "/v1alpha") {
		return base
	}
	return base + "/v1beta"
}

func modelHeaders(req *http.Request, protocol, key string) {
	switch protocol {
	case "anthropic":
		req.Header.Set("anthropic-version", "2023-06-01")
		if key != "" {
			req.Header.Set("x-api-key", key)
		}
	case "gemini":
		if key != "" {
			req.Header.Set("x-goog-api-key", key)
		}
	default:
		if key != "" {
			req.Header.Set("Authorization", "Bearer "+key)
		}
	}
}

// API keys must not follow redirects to another service.
func modelClient(timeout time.Duration) *http.Client {
	return &http.Client{Timeout: timeout, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if req.URL.Host != via[0].URL.Host || req.URL.Scheme != via[0].URL.Scheme || len(via) >= 10 {
			return http.ErrUseLastResponse
		}
		return nil
	}}
}

// DiscoverModels returns IDs and the working base URL independently.
func DiscoverModels(ctx context.Context, protocol, baseURL, apiKey string) ([]string, string, error) {
	base := cleanModelBase(baseURL)
	if base == "" {
		return nil, "", errors.New("请填写接口地址")
	}
	if !validModelProtocol(protocol) {
		return nil, "", errors.New("不支持的模型协议")
	}
	candidates := []string{base}
	if protocol == "anthropic" {
		candidates = []string{anthropicBase(base)}
	} else if protocol == "gemini" {
		candidates = []string{geminiBase(base)}
	} else if !strings.HasSuffix(base, "/v1") {
		candidates = append(candidates, base+"/v1")
	}

	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	client := modelClient(20 * time.Second)
	var lastErr error
	for _, candidate := range candidates {
		ids, err := listModelIDs(ctx, client, protocol, candidate, apiKey)
		if err == nil {
			if protocol == "anthropic" || protocol == "gemini" {
				candidate = base
			}
			return ids, candidate, nil
		}
		lastErr = err
	}
	return nil, "", lastErr
}

func listModelIDs(ctx context.Context, client *http.Client, protocol, base, key string) ([]string, error) {
	type modelInfo struct {
		ID, Name string
		Methods  []string `json:"supportedGenerationMethods"`
	}
	var ids []string
	seen := map[string]bool{}
	add := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	cursor := ""
	cursors := map[string]bool{}
	for {
		if cursors[cursor] {
			return nil, errors.New("模型接口重复返回同一分页，请手动填写模型 ID")
		}
		cursors[cursor] = true
		endpoint := base + "/models"
		if cursor != "" && protocol == "gemini" {
			endpoint += "?pageToken=" + url.QueryEscape(cursor)
		} else if cursor != "" {
			endpoint += "?after_id=" + url.QueryEscape(cursor)
		}
		req, err := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
		if err != nil {
			return nil, err
		}
		modelHeaders(req, protocol, key)
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		var page struct {
			Data, Models []modelInfo
			HasMore      bool   `json:"has_more"`
			LastID       string `json:"last_id"`
			NextPage     string `json:"nextPageToken"`
		}
		err = json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&page)
		resp.Body.Close()
		if resp.StatusCode >= 300 {
			return nil, fmt.Errorf("HTTP %d，请检查接口地址和 API Key", resp.StatusCode)
		}
		if err != nil {
			return nil, errors.New("未收到模型列表，可手动填写模型 ID")
		}
		before := len(ids)
		for _, m := range page.Data {
			add(m.ID)
		}
		for _, m := range page.Models {
			if protocol == "gemini" && len(m.Methods) > 0 && !contains(m.Methods, "generateContent") {
				continue
			}
			add(orDefault(m.ID, strings.TrimPrefix(m.Name, "models/")))
		}
		if protocol == "gemini" && page.NextPage != "" && page.NextPage != cursor {
			cursor = page.NextPage
			continue
		}
		if protocol != "anthropic" || !page.HasMore || page.LastID == "" || page.LastID == cursor || len(ids) == before {
			break
		}
		cursor = page.LastID
	}
	if len(ids) == 0 {
		return nil, errors.New("接口没有返回任何模型，可手动填写模型 ID")
	}
	return ids, nil
}

package app

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io/fs"
	"net/http"
	"strconv"
	"strings"
	"sync"
)

func wantsGzip(w http.ResponseWriter, r *http.Request) bool {
	w.Header().Add("Vary", "Accept-Encoding")
	for _, value := range r.Header.Values("Accept-Encoding") {
		for _, entry := range strings.Split(value, ",") {
			name, params, ok := strings.Cut(entry, ";")
			if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
				continue
			}
			if !ok {
				return true
			}
			key, val, _ := strings.Cut(params, "=")
			q, err := strconv.ParseFloat(strings.TrimSpace(val), 64)
			return strings.EqualFold(strings.TrimSpace(key), "q") && err == nil && q > 0 && q <= 1
		}
	}
	return false
}

// Only compress dashboard reads. Keep credentials, streamed responses and
// the external agent protocol out of this path.
func writeResult(w http.ResponseWriter, r *http.Request, pattern string, v any) {
	switch pattern {
	case "GET /api/overview", "GET /api/projects/{id}", "POST /api/projects/{id}/live",
		"GET /api/boards/{id}", "GET /api/servers", "GET /api/servers/{id}", "POST /api/servers/{id}/live",
		"GET /api/collectors/{id}/history", "GET /api/metrics", "GET /api/projects/{id}/topology",
		"GET /api/projects/{id}/resources/{resource}/usage", "GET /api/projects/{id}/resources/{resource}/cdn-usage":
		if wantsGzip(w, r) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Content-Encoding", "gzip")
			z, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
			defer z.Close()
			_ = json.NewEncoder(z).Encode(v)
			return
		}
	}
	writeJSON(w, http.StatusOK, v)
}

// Only called for files already found in the immutable embedded asset directory.
func serveCompressedAsset(w http.ResponseWriter, r *http.Request, sub fs.FS, path string, cache *sync.Map) bool {
	var mime string
	switch {
	case strings.HasSuffix(path, ".js"):
		mime = "text/javascript; charset=utf-8"
	case strings.HasSuffix(path, ".css"):
		mime = "text/css; charset=utf-8"
	default:
		return false
	}
	if !wantsGzip(w, r) || r.Header.Get("Range") != "" || (r.Method != "GET" && r.Method != "HEAD") {
		return false
	}
	value, ok := cache.Load(path)
	if !ok {
		raw, err := fs.ReadFile(sub, path)
		if err != nil {
			return false
		}
		var b bytes.Buffer
		z := gzip.NewWriter(&b)
		_, _ = z.Write(raw)
		_ = z.Close()
		value, _ = cache.LoadOrStore(path, b.Bytes())
	}
	body := value.([]byte)
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Content-Encoding", "gzip")
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	if r.Method == "GET" {
		_, _ = w.Write(body)
	}
	return true
}

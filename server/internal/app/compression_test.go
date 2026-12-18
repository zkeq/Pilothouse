package app

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
)

func gunzipResponse(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	z, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	b, err := io.ReadAll(z)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestDashboardCompression(t *testing.T) {
	for _, tc := range []struct {
		route, accept string
		compressed    bool
	}{
		{"GET /api/overview", "br, gzip", true},
		{"GET /api/projects/{id}", "GZip; q=0.5", true},
		{"POST /api/projects/{id}/live", "gzip", true},
		{"GET /api/overview", "gzip;q=0, br", false},
		{"GET /api/overview", "", false},
		{"GET /api/settings", "gzip", false},
		{"POST /api/login/exchange", "gzip", false},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.Header.Set("Accept-Encoding", tc.accept)
		w := httptest.NewRecorder()
		writeResult(w, r, tc.route, map[string]int{"value": 42})
		if (w.Header().Get("Content-Encoding") == "gzip") != tc.compressed {
			t.Fatalf("%+v: %v", tc, w.Header())
		}
		raw := w.Body.String()
		if tc.compressed {
			raw = gunzipResponse(t, w)
		}
		if strings.TrimSpace(raw) != `{"value":42}` {
			t.Fatalf("bad result for %+v", tc)
		}
	}
}

func TestEmbeddedAssetCompression(t *testing.T) {
	files := fstest.MapFS{"assets/main.js": &fstest.MapFile{Data: bytes.Repeat([]byte("a"), 1000)}}
	var cache sync.Map
	for _, hdr := range []string{"", "", "bytes=1-9"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/assets/main.js", nil)
		r.Header.Set("Accept-Encoding", "gzip")
		r.Header.Set("Range", hdr)
		served := serveCompressedAsset(w, r, files, "assets/main.js", &cache)
		if served != (hdr == "") || w.Header().Get("Vary") != "Accept-Encoding" {
			t.Fatal(w.Header())
		}
		if served && (w.Body.Len() >= 1000 || gunzipResponse(t, w) != strings.Repeat("a", 1000)) {
			t.Fatal("bad asset")
		}
	}
}

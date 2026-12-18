package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo/netproxy"
)

const (
	cnbRelease = "https://cnb.cool/onmicrosoft/Pilothouse/-/releases"
	ghRelease  = "https://github.com/zkeq/Pilothouse/releases"
	mirror     = "https://server.dev-tool.cool/clients"
)

var stableVersion = regexp.MustCompile("^[0-9]{1,3}[.][0-9]{1,3}[.][0-9]{1,3}$")

// One instance per check. MyGo retains this instance for the approved download.
type releaseSource struct {
	client          *http.Client
	target          string
	bases           []string
	version         string
	size            int64
	selected        string
	requiredVersion string
}

func newSource() *releaseSource {
	target := "windows-amd64"
	if runtime.GOOS == "darwin" {
		target = "darwin-universal"
	}
	// Use the device's time zone, without sending an IP lookup to a third party.
	_, offset := time.Now().Zone()
	bases := []string{ghRelease, cnbRelease, mirror}
	if offset == 8*3600 {
		bases[0], bases[1] = bases[1], bases[0]
	}
	transport := netproxy.Transport().Clone()
	transport.ResponseHeaderTimeout = 8 * time.Second
	return &releaseSource{target: target, bases: bases, client: &http.Client{
		Transport: transport, Timeout: 5 * time.Minute,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > 5 || req.URL.Scheme != "https" || req.URL.User != nil {
				return errors.New("invalid release redirect")
			}
			return nil
		},
	}}
}

func assetURL(base, version, file string) string {
	if base == mirror {
		return base + "/" + file
	}
	if version == "" {
		return base + "/latest/download/" + file
	}
	return base + "/download/v" + version + "/" + file
}

func (s *releaseSource) get(ctx context.Context, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept-Encoding", "identity")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK || strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/html") {
		resp.Body.Close()
		return nil, fmt.Errorf("release unavailable: %s", resp.Status)
	}
	return resp, nil
}

func (s *releaseSource) archive(version string) string {
	return "pilothouse-" + version + "-" + s.target + ".tar.gz"
}

func (s *releaseSource) Manifest(ctx context.Context, _ bool) (io.ReadCloser, error) {
	for len(s.bases) > 0 {
		base := s.bases[0]
		s.bases = s.bases[1:]
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		attempt, cancel := context.WithTimeout(ctx, 7*time.Second)
		resp, err := s.get(attempt, assetURL(base, "", "update-"+s.target+".json"))
		if err != nil {
			cancel()
			continue
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, 65537))
		resp.Body.Close()
		cancel()
		var m struct {
			Version, URL, Date, Signature, Notes string
			Size                                 int64
		}
		if err != nil || len(data) > 65536 || json.Unmarshal(data, &m) != nil || !stableVersion.MatchString(m.Version) ||
			m.Size <= 0 || m.Size > 128<<20 || m.URL != mirror+"/"+s.archive(m.Version) {
			continue
		}
		sig, err := base64.StdEncoding.DecodeString(m.Signature)
		if err != nil || len(sig) != 64 {
			continue
		}
		if s.requiredVersion != "" && m.Version != s.requiredVersion {
			continue
		}
		s.selected, s.version, s.size = base, m.Version, m.Size
		// Forward only whole-package fields, never untrusted delta URLs.
		encoded, _ := json.Marshal(map[string]any{"version": m.Version, "url": m.URL, "signature": m.Signature,
			"notes": m.Notes, "date": m.Date, "size": m.Size})
		return io.NopCloser(bytes.NewReader(encoded)), nil
	}
	return nil, errors.New("no client update manifest available")
}

var interrupted = errors.New("interrupted release download")

type archiveBody struct {
	io.Closer
	reader    *bufio.Reader
	remaining int64
}

func (b *archiveBody) Read(p []byte) (int, error) {
	n, err := b.reader.Read(p)
	b.remaining -= int64(n)
	if err != nil && (err != io.EOF || b.remaining > 0) {
		return n, interrupted
	}
	return n, err
}

func (s *releaseSource) Open(ctx context.Context, raw string) (io.ReadCloser, error) {
	name := s.archive(s.version)
	if s.version == "" || raw != mirror+"/"+name {
		return nil, errors.New("unexpected archive")
	}
	resp, err := s.get(ctx, assetURL(s.selected, s.version, name))
	if err != nil {
		return nil, interrupted
	}
	reader := bufio.NewReader(resp.Body)
	header, err := reader.Peek(2)
	if err != nil || !bytes.Equal(header, []byte{0x1f, 0x8b}) || (resp.ContentLength >= 0 && resp.ContentLength != s.size) {
		resp.Body.Close()
		return nil, interrupted
	}
	return &archiveBody{Closer: resp.Body, reader: reader, remaining: s.size}, nil
}

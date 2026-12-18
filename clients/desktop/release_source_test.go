package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
)

type fakeReleaseTransport func(*http.Request) (*http.Response, error)

func (f fakeReleaseTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSourceFallbackAndVersionPin(t *testing.T) {
	s := newSource()
	s.bases = []string{cnbRelease, ghRelease, mirror}
	s.requiredVersion = "0.1.9"
	calls := 0
	s.client.Transport = fakeReleaseTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		version := "0.1.9"
		status := 200
		switch r.URL.Host {
		case "cnb.cool":
			status = 403
		case "github.com":
			version = "0.2.0"
		}
		data := fmt.Sprintf(`{"version":"%s","size":3,"url":"%s/%s","signature":"%s"}`, version, mirror, s.archive(version), base64.StdEncoding.EncodeToString(make([]byte, 64)))
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(data))}, nil
	})
	body, err := s.Manifest(context.Background(), false)
	if err != nil {
		t.Fatal(err)
	}
	body.Close()
	if calls != 3 || s.selected != mirror || s.version != s.requiredVersion {
		t.Fatal("source or version changed")
	}
	if _, err = s.Open(context.Background(), mirror+"/wrong.tar.gz"); err == nil || calls != 3 {
		t.Fatal("accepted wrong URL")
	}
}

func TestRepositoryDownload(t *testing.T) {
	s := newSource()
	s.selected = ghRelease
	s.version = "0.1.9"
	s.size = 3
	name := s.archive(s.version)
	for _, data := range []string{"<html>", "\x1f\x8b", "\x1f\x8b\x00"} {
		s.client.Transport = fakeReleaseTransport(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() != ghRelease+"/download/v0.1.9/"+name {
				t.Fatal("not pinned to selected release")
			}
			return &http.Response{StatusCode: 200, ContentLength: -1, Body: io.NopCloser(strings.NewReader(data))}, nil
		})
		body, err := s.Open(context.Background(), mirror+"/"+name)
		if err == nil {
			_, err = io.ReadAll(body)
			body.Close()
		}
		if len(data) == 3 && err != nil || len(data) != 3 && !errors.Is(err, interrupted) {
			t.Fatalf("unexpected download result: %v", err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := s.Manifest(ctx, false); !errors.Is(err, context.Canceled) {
		t.Fatal("ignored cancellation")
	}
}

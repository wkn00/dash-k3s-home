package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fetch bypasses the client's transparent gzip, so a test sees exactly the
// headers and bytes that went over the wire.
func fetch(t *testing.T, h http.Handler, path string, header map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func gunzip(t *testing.T, b []byte) []byte {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("not gzip: %v", err)
	}
	out, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("gunzip: %v", err)
	}
	return out
}

func TestStateAndPageAreGzippedWhenAccepted(t *testing.T) {
	s := newTestServer(t)
	s.SampleOnce(context.Background())
	h := s.Handler()
	for _, path := range []string{"/api/state", "/"} {
		plain := fetch(t, h, path, nil)
		if enc := plain.Header().Get("Content-Encoding"); enc != "" {
			t.Errorf("%s: Content-Encoding %q for a client that never offered gzip", path, enc)
		}
		zipped := fetch(t, h, path, map[string]string{"Accept-Encoding": "gzip, br"})
		if enc := zipped.Header().Get("Content-Encoding"); enc != "gzip" {
			t.Fatalf("%s: Content-Encoding %q, want gzip", path, enc)
		}
		if v := zipped.Header().Get("Vary"); v != "Accept-Encoding" {
			t.Errorf("%s: Vary %q, want Accept-Encoding", path, v)
		}
		if !bytes.Equal(gunzip(t, zipped.Body.Bytes()), plain.Body.Bytes()) {
			t.Errorf("%s: the gzipped body differs from the plain one", path)
		}
	}
	refused := fetch(t, h, "/", map[string]string{"Accept-Encoding": "gzip;q=0"})
	if refused.Header().Get("Content-Encoding") != "" {
		t.Error("gzip sent to a client that refused it with q=0")
	}
}

// Between two samples nothing has changed, so an open tab must cost a
// header exchange and not the whole snapshot again.
func TestStateAnswersNotModifiedUntilTheNextSample(t *testing.T) {
	s := newTestServer(t)
	s.SampleOnce(context.Background())
	h := s.Handler()

	tag := fetch(t, h, "/api/state", nil).Header().Get("ETag")
	if tag == "" {
		t.Fatal("no ETag on /api/state")
	}
	// Cloudflare weakens a strong tag when it compresses the response.
	for _, sent := range []string{tag, "W/" + tag} {
		rec := fetch(t, h, "/api/state", map[string]string{"If-None-Match": sent})
		if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
			t.Errorf("If-None-Match %s: status %d with %d bytes, want an empty 304", sent, rec.Code, rec.Body.Len())
		}
	}

	s.SampleOnce(context.Background())
	if rec := fetch(t, h, "/api/state", map[string]string{"If-None-Match": tag}); rec.Code != http.StatusOK {
		t.Errorf("after a new sample: status %d, want 200", rec.Code)
	}
}

// Encoding is the expensive part of a request. It happens once per sample
// however many tabs are open, and not at all while nobody is watching.
func TestStateIsEncodedOncePerSampleAndOnlyOnDemand(t *testing.T) {
	s := newTestServer(t)
	s.SampleOnce(context.Background())
	s.SampleOnce(context.Background())
	if n := s.encodes.Load(); n != 0 {
		t.Errorf("%d encodes with no viewer, want 0", n)
	}
	h := s.Handler()
	for range 5 {
		fetch(t, h, "/api/state", map[string]string{"Accept-Encoding": "gzip"})
	}
	if n := s.encodes.Load(); n != 1 {
		t.Errorf("%d encodes for five requests in one sample, want 1", n)
	}
}

func TestFontIsServedSameOrigin(t *testing.T) {
	rec := fetch(t, newTestServer(t).Handler(), "/static/font/geist.woff2", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d, want 200", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "font/woff2" {
		t.Errorf("Content-Type %q, want font/woff2", ct)
	}
	if !strings.HasPrefix(rec.Body.String(), "wOF2") {
		t.Error("body is not a woff2 file")
	}
}

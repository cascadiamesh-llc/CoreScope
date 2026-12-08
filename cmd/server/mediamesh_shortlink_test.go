package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// /mediamesh is a short address for the MediaMesh overview.
func TestMediaMeshShortLink(t *testing.T) {
	_, router := setupTestServer(t)
	for _, m := range []string{"GET", "HEAD"} {
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(m, "/mediamesh", nil))
		if rec.Code != http.StatusFound || rec.Header().Get("Location") != "/#/analytics?tab=mediamesh" {
			t.Fatalf("%s: %d %q", m, rec.Code, rec.Header().Get("Location"))
		}
	}
}

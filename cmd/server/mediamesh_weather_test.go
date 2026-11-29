package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Open-Meteo busy for a moment: asked again, and the answer comes through.
func TestFetchWeatherRetries(t *testing.T) {
	var n int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if atomic.AddInt32(&n, 1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		w.Write([]byte(`{"hourly":{}}`))
	}))
	defer ts.Close()
	body, err := fetchWeather(ts.URL)
	if got := atomic.LoadInt32(&n); err != nil || string(body) != `{"hourly":{}}` || got != 2 {
		t.Fatalf("body=%q err=%v tries=%d", body, err, atomic.LoadInt32(&n))
	}
}

// Open-Meteo down: the copy from a few hours ago still forecasts.
func TestWeatherServesLastCopyWhenDown(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadRequest)
	}))
	defer ts.Close()
	old := weatherURL
	weatherURL = ts.URL + "/?lat=%.2f&lon=%.2f"
	defer func() { weatherURL = old }()
	weatherCache.Lock()
	weatherCache.m = map[string]weatherEntry{"47.6,-122.3": {at: time.Now().Add(-3 * time.Hour), body: []byte(`{"kept":1}`)}}
	weatherCache.Unlock()
	defer func() { weatherCache.Lock(); weatherCache.m = map[string]weatherEntry{}; weatherCache.Unlock() }()

	s := &Server{}
	rec := httptest.NewRecorder()
	s.handleMediaMeshWeather(rec, httptest.NewRequest("GET", "/api/mediamesh/weather?lat=47.61&lon=-122.33", nil))
	if rec.Code != 200 || rec.Body.String() != `{"kept":1}` || rec.Header().Get("X-Weather-Stale") == "" {
		t.Fatalf("code=%d body=%q stale=%q", rec.Code, rec.Body.String(), rec.Header().Get("X-Weather-Stale"))
	}
	rec = httptest.NewRecorder()
	s.handleMediaMeshWeather(rec, httptest.NewRequest("GET", "/api/mediamesh/weather?lat=40.00&lon=-100.00", nil))
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "did not answer") {
		t.Fatalf("nothing kept: code=%d body=%q", rec.Code, rec.Body.String())
	}
}

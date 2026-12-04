package main

// Will it last the winter? (docs/mediamesh-power.md): what a repeater
// transmits, from what the observers heard it relay, and the sun where it
// is, for MediaMeshLab's solar sizing.
//
//   GET /api/analytics/mediamesh/power?pk=<public key>
//     the last 7 days: transmissions it relayed on the main mesh and on
//     radio2, and their time on air at each radio's preset.
//   GET /api/mediamesh/sun?lat=&lon=
//     the last year's daily sun on a panel facing south at 45°, from
//     Open-Meteo's archive (peak sun hours: kWh/m² a day).

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/meshcore-analyzer/lora"
)

const powerDays = 7

// powerRadio: one radio's relaying over the window.
type powerRadio struct {
	Relayed  int     `json:"relayed"`
	AirtimeS float64 `json:"airtimeS"`
}

// relayedAirtime: what pk relayed in the window, by radio. Only
// transmissions whose path names it by its full key count (the analyzer
// resolved the hop to it), so it's at least this much; a hop known only by
// a one-byte prefix that many repeaters share isn't counted.
func relayedAirtime(list []*StoreTx, since string, onRadio2 func(*StoreTx) bool, main, r2 lora.Preset) (m, r powerRadio) {
	seen := make(map[int]bool, len(list))
	for _, tx := range list {
		if tx == nil || seen[tx.ID] || tx.FirstSeen < since {
			continue
		}
		seen[tx.ID] = true
		n := len(tx.RawHex) / 2
		if n <= 0 {
			n = 40
		}
		if onRadio2 != nil && onRadio2(tx) {
			r.Relayed++
			r.AirtimeS += lora.TimeOnAir(n, r2).Seconds()
		} else {
			m.Relayed++
			m.AirtimeS += lora.TimeOnAir(n, main).Seconds()
		}
	}
	return m, r
}

// GET /api/analytics/mediamesh/power?pk=
func (s *Server) handleMediaMeshPower(w http.ResponseWriter, r *http.Request) {
	pk := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("pk")))
	if len(pk) != 64 || strings.Trim(pk, "0123456789abcdef") != "" {
		writeError(w, http.StatusBadRequest, "pk: a repeater's full public key please")
		return
	}
	if (s.cfg != nil && s.cfg.IsBlacklisted(pk)) || s.isPubkeyHidden(pk) || s.store == nil {
		writeError(w, http.StatusNotFound, "Not found")
		return
	}
	now := time.Now().UTC()
	since := now.Add(-powerDays * 24 * time.Hour).Format(time.RFC3339)
	mainP := s.store.resolveLoRaPreset()
	r2 := mmRadio2Preset()
	s.store.mu.RLock()
	m, rr := relayedAirtime(s.store.byPathHop[pk], since, txMediaMesh, mainP, r2)
	s.store.mu.RUnlock()
	w.Header().Set("Cache-Control", "public, max-age=600")
	writeJSON(w, map[string]interface{}{
		"from": since, "to": now.Format(time.RFC3339), "days": powerDays,
		"main": m, "radio2": rr,
		"mainPreset": presetJSON(mainP), "radio2Preset": presetJSON(r2),
	})
}

// ---- The sun ---------------------------------------------------------------

// sunURL: the archive's hourly sun on a panel tilted 45° facing south
// (azimuth 0 is south in Open-Meteo), W/m², for the dates given.
var sunURL = "https://archive-api.open-meteo.com/v1/archive?latitude=%.1f&longitude=%.1f&start_date=%s&end_date=%s&hourly=global_tilted_irradiance&tilt=45&azimuth=0&timezone=UTC"

// SunDay is one day's sun on the panel: kWh/m², the same number as peak
// sun hours.
type SunDay struct {
	Date string  `json:"date"`
	PSH  float64 `json:"psh"`
}

var sunCache = struct {
	sync.Mutex
	m map[string]sunEntry
}{m: map[string]sunEntry{}}

type sunEntry struct {
	at   time.Time
	days []SunDay
}

// sunDays sums an archive answer's hours into days.
func sunDays(body []byte) ([]SunDay, error) {
	var a struct {
		Hourly struct {
			Time []string   `json:"time"`
			GTI  []*float64 `json:"global_tilted_irradiance"`
		} `json:"hourly"`
	}
	if err := json.Unmarshal(body, &a); err != nil {
		return nil, err
	}
	if len(a.Hourly.Time) == 0 || len(a.Hourly.Time) != len(a.Hourly.GTI) {
		return nil, fmt.Errorf("the archive sent no sun")
	}
	sum := map[string]float64{}
	hours := map[string]int{}
	for i, t := range a.Hourly.Time {
		if len(t) < 10 || a.Hourly.GTI[i] == nil {
			continue
		}
		d := t[:10]
		sum[d] += *a.Hourly.GTI[i] / 1000
		hours[d]++
	}
	out := make([]SunDay, 0, len(sum))
	for d, v := range sum {
		if hours[d] < 20 { // a day the archive hasn't filled in yet
			continue
		}
		out = append(out, SunDay{Date: d, PSH: float64(int(v*100+0.5)) / 100})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date < out[j].Date })
	if len(out) < 300 {
		return nil, fmt.Errorf("the archive sent only %d days", len(out))
	}
	return out, nil
}

// GET /api/mediamesh/sun?lat=&lon=
func (s *Server) handleMediaMeshSun(w http.ResponseWriter, r *http.Request) {
	lat, err1 := strconv.ParseFloat(r.URL.Query().Get("lat"), 64)
	lon, err2 := strconv.ParseFloat(r.URL.Query().Get("lon"), 64)
	if err1 != nil || err2 != nil || lat < -90 || lat > 90 || lon < -180 || lon > 180 {
		writeError(w, http.StatusBadRequest, "lat and lon please")
		return
	}
	key := fmt.Sprintf("%.1f,%.1f", lat, lon)
	sunCache.Lock()
	e, ok := sunCache.m[key]
	sunCache.Unlock()
	// a year of history: worth keeping a week
	if !ok || time.Since(e.at) > 7*24*time.Hour {
		// the archive runs a few days behind
		end := time.Now().UTC().AddDate(0, 0, -6)
		start := end.AddDate(-1, 0, 1)
		body, err := fetchWeather(fmt.Sprintf(sunURL, lat, lon, start.Format("2006-01-02"), end.Format("2006-01-02")))
		var days []SunDay
		if err == nil {
			days, err = sunDays(body)
		}
		switch {
		case err == nil:
			e = sunEntry{at: time.Now(), days: days}
			sunCache.Lock()
			if len(sunCache.m) > 200 {
				sunCache.m = map[string]sunEntry{}
			}
			sunCache.m[key] = e
			sunCache.Unlock()
		case ok:
			log.Printf("[mediamesh] sun: %v; serving the copy from %s", err, e.at.UTC().Format(time.RFC3339))
		default:
			log.Printf("[mediamesh] sun: %v", err)
			writeError(w, http.StatusBadGateway, err.Error())
			return
		}
	}
	w.Header().Set("Cache-Control", "public, max-age=86400")
	writeJSON(w, map[string]interface{}{"lat": lat, "lon": lon, "tilt": 45, "facing": "south", "days": e.days, "source": "Open-Meteo historical weather (ERA5)"})
}

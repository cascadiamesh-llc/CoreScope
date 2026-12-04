package main

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/meshcore-analyzer/lora"
)

// What a repeater relayed, by radio, in the window, each transmission once.
func TestRelayedAirtime(t *testing.T) {
	main := lora.Preset{BWkHz: 62.5, SF: 8, CR: 5, Preamble: lora.PreambleForSF(8)}
	r2 := mmRadio2Preset()
	hex40 := strings.Repeat("ab", 40)
	a := &StoreTx{ID: 1, FirstSeen: "2026-12-03T10:00:00Z", RawHex: hex40}
	b := &StoreTx{ID: 2, FirstSeen: "2026-12-03T11:00:00Z", RawHex: hex40}
	old := &StoreTx{ID: 3, FirstSeen: "2026-11-01T11:00:00Z", RawHex: hex40}
	media := &StoreTx{ID: 4, FirstSeen: "2026-12-03T12:00:00Z", RawHex: strings.Repeat("cd", 180)}
	onR2 := func(tx *StoreTx) bool { return tx.ID == 4 }
	m, r := relayedAirtime([]*StoreTx{a, b, a, old, media, nil}, "2026-11-26T00:00:00Z", onR2, main, r2)
	if m.Relayed != 2 || r.Relayed != 1 {
		t.Fatalf("main %+v radio2 %+v", m, r)
	}
	if want := 2 * lora.TimeOnAir(40, main).Seconds(); math.Abs(m.AirtimeS-want) > 1e-9 {
		t.Fatalf("main airtime %v, want %v", m.AirtimeS, want)
	}
	if want := lora.TimeOnAir(180, r2).Seconds(); math.Abs(r.AirtimeS-want) > 1e-9 {
		t.Fatalf("radio2 airtime %v, want %v", r.AirtimeS, want)
	}
}

// The archive's hours summed into days; part-filled days left out.
func TestSunDays(t *testing.T) {
	var times, vals []string
	start := time.Date(2025, 12, 1, 0, 0, 0, 0, time.UTC)
	for h := 0; h < 24*310; h++ {
		ts := start.Add(time.Duration(h) * time.Hour)
		times = append(times, fmt.Sprintf("%q", ts.Format("2006-01-02T15:04")))
		v := "0"
		if ts.Hour() >= 10 && ts.Hour() < 14 {
			v = "250"
		}
		if h >= 24*309+18 { // the last day only partly there
			v = "null"
		}
		vals = append(vals, v)
	}
	body := fmt.Sprintf(`{"hourly":{"time":[%s],"global_tilted_irradiance":[%s]}}`, strings.Join(times, ","), strings.Join(vals, ","))
	days, err := sunDays([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 309 || days[0].Date != "2025-12-01" || days[0].PSH != 1 {
		t.Fatalf("%d days, first %+v", len(days), days[0])
	}
	if _, err := sunDays([]byte(`{"hourly":{"time":[],"global_tilted_irradiance":[]}}`)); err == nil {
		t.Fatal("no sun should be an error")
	}
}

func TestOfferChecks(t *testing.T) {
	if cleanHandle("  ") != "" || cleanHandle("<b>x</b>") != "" || cleanHandle(strings.Repeat("x", 41)) != "" {
		t.Fatal("bad handles let through")
	}
	if cleanHandle(" hilltop 🌲 ") != "hilltop 🌲" {
		t.Fatal("a good handle")
	}
	if !validGap("rep:1ea5") || !validGap("spot:47.53,-122.03") || validGap("x") || validGap("") {
		t.Fatal("gap keys")
	}
	lat, lon := offerCell(47.6123, -122.3311)
	lat2, lon2 := offerCell(47.6149, -122.3270)
	if lat != lat2 || lon != lon2 {
		t.Fatalf("one cell: %v,%v vs %v,%v", lat, lon, lat2, lon2)
	}
	if _, lon3 := offerCell(47.6101, -122.3240); lon3 == lon {
		t.Fatal("the next cell east is another cell")
	}
	if math.Abs(lat-47.615) > 1e-9 {
		t.Fatalf("its middle: %v", lat)
	}
}

func TestOffersStore(t *testing.T) {
	db := openKeepDB(t)
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	id, tok, err := addOffer(db, "spot:47.53,-122.03", "hal", 47.5312, -122.0333, []string{"roof", "power"}, now)
	if err != nil || id == 0 || len(tok) != 32 {
		t.Fatalf("%v %v %q", id, err, tok)
	}
	list, err := listOffers(db)
	if err != nil || len(list) != 1 {
		t.Fatalf("%v %+v", err, list)
	}
	o := list[0]
	if o.Handle != "hal" || o.Status != "offered" || o.Kind != "offer" || len(o.Has) != 2 || o.Lat == 47.5312 {
		t.Fatalf("%+v", o)
	}
	var stored string
	if err := db.QueryRow(`SELECT token FROM mm_host_offers WHERE id = ?`, id).Scan(&stored); err != nil || stored == tok || stored != tokenHash(tok) {
		t.Fatal("the token is kept only hashed")
	}
	for i := 1; i < offerMaxPerGap; i++ {
		if _, _, err := addOffer(db, "spot:47.53,-122.03", "x", 47.5, -122.0, nil, now); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := addOffer(db, "spot:47.53,-122.03", "x", 47.5, -122.0, nil, now); err == nil {
		t.Fatal("a gap takes 20")
	}
}

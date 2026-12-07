package main

import (
	"testing"
	"time"
)

func TestLongestHop(t *testing.T) {
	places := map[string][3]float64{"aa": {47.60, -122.33}, "bb": {47.60, -122.13}, "cc": {47.70, -122.33}}
	place := func(h string) (string, float64, float64, bool) {
		p, ok := places[h]
		if !ok {
			return "", 0, 0, false
		}
		return "R-" + h, p[0], p[1], true
	}
	at := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	c := longestHop([]watchTimedPath{{path: []string{"aa", "cc"}, at: at}, {path: []string{"cc", "zz", "aa", "bb"}, at: at.Add(time.Hour)}}, place)
	if c == nil || c.value != 15 || c.detail["from"] != "R-aa" || c.detail["to"] != "R-bb" || !c.at.Equal(at.Add(time.Hour)) {
		t.Fatalf("%+v", c)
	}
	if longestHop([]watchTimedPath{{path: []string{"aa", "zz"}}}, place) != nil {
		t.Fatal("an unplaced hop isn't a hop")
	}
}

func TestMilestoneRecordsAndPlaces(t *testing.T) {
	db := openKeepDB(t)
	nearOf := func(pk string) string {
		return map[string]string{"o1": "Bothell, WA", "o2": "Rainier Valley, Seattle"}[pk]
	}
	clips := []MediaMeshClip{
		{SID: "a", Kind: "photo", At: "2026-12-06T10:00:00Z", Outcome: "whole", Hops: 3, Observer: "o1"},
		{SID: "b", Kind: "voice", At: "2026-12-06T11:00:00Z", Outcome: "partial", Hops: 6, Observer: "o2"},
		{SID: "c", Kind: "photo", At: "2026-12-06T12:00:00Z", Outcome: "parity", Hops: 4, Observer: "o1"},
	}
	c := mostHops(clips, nearOf)
	if c == nil || c.value != 4 || c.detail["near"] != "Bothell, WA" {
		t.Fatalf("%+v", c)
	}
	places := firstWholeByPlace(clips, nearOf)
	if len(places) != 1 || places["Bothell"] == nil || places["Bothell"].at.Format(time.RFC3339) != "2026-12-06T10:00:00Z" {
		t.Fatalf("%+v", places)
	}
	if err := ensureMMMilestones(db); err != nil {
		t.Fatal(err)
	}
	// the first one starts the record, unsung
	if err := noteRecord(db, nil, "hops", c, 1, "hops:4"); err != nil {
		t.Fatal(err)
	}
	all, _ := readMilestones(db)
	if len(all) != 1 || !all[0].seeded {
		t.Fatalf("%+v", all)
	}
	// not by enough: nothing; past it: a milestone
	noteRecord(db, all, "hops", &milestoneCand{value: 4.5, at: time.Now()}, 1, "hops:4.5")
	noteRecord(db, all, "hops", &milestoneCand{value: 5, at: time.Now(), detail: map[string]string{"kind": "photo"}}, 1, "hops:5")
	all, _ = readMilestones(db)
	if len(all) != 2 || all[1].seeded || all[1].Value != 5 || all[1].Detail["kind"] != "photo" || all[1].Detail["prev"] != "4" {
		t.Fatalf("%+v", all)
	}
	if rec, ok := recordOf(all, "hops"); !ok || rec.Value != 5 {
		t.Fatalf("%+v", rec)
	}
}

func TestClipDaysAndBackbone(t *testing.T) {
	db := openKeepDB(t)
	if err := ensureMMClips(db); err != nil {
		t.Fatal(err)
	}
	// Dec 5 (Pacific) has 7 clips, one of them at 03:00 UTC on Dec 6; Dec 6 has 2 so far
	for _, r := range []struct {
		t string
		n int
	}{{"2026-12-05T20:00:00Z", 4}, {"2026-12-06T03:00:00Z", 3}, {"2026-12-04T20:00:00Z", 5}, {"2026-12-06T20:00:00Z", 2}} {
		db.Exec(`INSERT INTO mm_clip_hours (t, packets, clips, partial) VALUES (?, 0, ?, 0)`, r.t, r.n)
	}
	now := time.Date(2026, 12, 6, 22, 0, 0, 0, time.UTC)
	best, today, err := clipDays(db, now)
	if err != nil || best == nil || best.value != 7 || best.detail["day"] != "2026-12-05" || today != 2 {
		t.Fatalf("%+v %d %v", best, today, err)
	}
	b := backboneLongest([]mmDay{{Day: "2026-12-01", Backbone: []mmDayEdge{{A: "x", B: "y", ALat: 47.6, ALon: -122.33, BLat: 47.6, BLon: -122.13}, {A: "p", B: "q", BLat: 1}}}})
	if b == nil || b.value != 15 || b.detail["from"] != "x" {
		t.Fatalf("%+v", b)
	}
}

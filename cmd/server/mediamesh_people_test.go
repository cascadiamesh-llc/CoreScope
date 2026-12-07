package main

import (
	"testing"
	"time"
)

func TestWeekOf(t *testing.T) {
	for in, want := range map[string]string{
		"2026-12-07T10:00:00Z": "2026-12-07", // a Monday
		"2026-12-13T23:59:00Z": "2026-12-07", // the Sunday after
		"2026-12-06T08:00:00Z": "2026-11-30",
		"2027-01-02T00:00:00Z": "2026-12-28",
	} {
		ts, _ := time.Parse(time.RFC3339, in)
		if got := weekOf(ts); got != want {
			t.Errorf("weekOf(%s) = %s, want %s", in, got, want)
		}
	}
}

func TestClipSender(t *testing.T) {
	if clipSender(map[string]interface{}{"sender": " Hal "}) != "Hal" {
		t.Fatal("the sender field")
	}
	if clipSender(map[string]interface{}{"text": "Jade 🌲: VI1:abc:1:2:0"}) != "Jade 🌲" {
		t.Fatal("from the text")
	}
	if clipSender(map[string]interface{}{"text": "VI1:abc:1:2:0"}) != "" {
		t.Fatal("no name")
	}
}

// Kept as salted hashes by week; counts, who's new, who came back.
func TestPeopleWeeks(t *testing.T) {
	db := openKeepDB(t)
	salt, err := peopleSalt(db)
	if err != nil || len(salt) != 32 {
		t.Fatalf("%q %v", salt, err)
	}
	if again, _ := peopleSalt(db); again != salt {
		t.Fatal("one salt per database")
	}
	day := func(s string) time.Time { ts, _ := time.Parse("2006-01-02", s); return ts.Add(12 * time.Hour) }
	seen := []personSeen{
		{"Hal", day("2026-11-23")}, {"Ann", day("2026-11-24")},
		{"hal ", day("2026-11-30")}, {"Bo", day("2026-12-01")}, {"Bo", day("2026-12-02")},
		{"Cy", day("2026-12-08")}, {"Ann", day("2026-12-08")},
	}
	if err := notePeople(db, salt, "sender", seen); err != nil {
		t.Fatal(err)
	}
	if err := notePeople(db, salt, "helper", []personSeen{{"ab12", day("2026-12-08")}}); err != nil {
		t.Fatal(err)
	}
	var stored string
	db.QueryRow(`SELECT who FROM mm_people LIMIT 1`).Scan(&stored)
	if stored == "" || stored == "Hal" || stored == "hal" || len(stored) != 32 {
		t.Fatalf("kept as %q", stored)
	}
	out, err := readPeople(db, 4, day("2026-12-12"))
	if err != nil {
		t.Fatal(err)
	}
	weeks := out["weeks"].([]PeopleWeek)
	if len(weeks) != 4 || weeks[0].Week != "2026-11-16" || weeks[3].Week != "2026-12-07" {
		t.Fatalf("%+v", weeks)
	}
	if w := weeks[1]; w.Senders != 2 || w.NewSenders != 2 {
		t.Fatalf("Nov 23: %+v", w)
	}
	if w := weeks[2]; w.Senders != 2 || w.NewSenders != 1 {
		t.Fatalf("Nov 30 (Hal back, Bo new, once): %+v", w)
	}
	if w := weeks[3]; w.Senders != 2 || w.NewSenders != 1 || w.Helpers != 1 || w.NewHelpers != 1 {
		t.Fatalf("Dec 7: %+v", w)
	}
	if out["everSenders"] != 4 || out["sendersFrom"] != "2026-11-23" {
		t.Fatalf("%v %v", out["everSenders"], out["sendersFrom"])
	}
	// new on Nov 23: Hal came back, Ann didn't (Dec 7 isn't the week after); Bo, new Nov 30, didn't
	if cb := out["cameBack"].(map[string]int); cb["of"] != 3 || cb["n"] != 1 {
		t.Fatalf("came back %+v", cb)
	}
}

func TestHelpersSince(t *testing.T) {
	db := openKeepDB(t)
	if _, err := db.Exec(`CREATE TABLE points (radio TEXT, t INTEGER); CREATE TABLE receipts (radio TEXT, at INTEGER)`); err != nil {
		t.Fatal(err)
	}
	mon, _ := time.Parse(time.RFC3339, "2026-11-30T00:00:00Z")
	db.Exec(`INSERT INTO points VALUES ('aa', ?), ('aa', ?), ('aa', ?)`, mon.Unix()+60, mon.Unix()+86400*6, mon.Unix()+86400*7+5)
	db.Exec(`INSERT INTO receipts VALUES ('bb', ?)`, mon.Unix()+100)
	got, err := helpersSince(db, mon.Add(-time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	weeks := map[string]int{}
	for _, p := range got {
		weeks[p.id+" "+weekOf(p.at)]++
	}
	if len(got) != 3 || weeks["aa 2026-11-30"] != 1 || weeks["aa 2026-12-07"] != 1 || weeks["bb 2026-11-30"] != 1 {
		t.Fatalf("%v", weeks)
	}
}

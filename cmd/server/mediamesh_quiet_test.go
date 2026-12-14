package main

import (
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

// Every repeater the analyzer knows is noted and kept after its mark goes;
// the newest evidence wins; an off mark is never noted as running.
func TestNoteMMRepeaters(t *testing.T) {
	db, err := sql.Open("sqlite3", "file:"+filepath.Join(t.TempDir(), "q.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := noteMMRepeaters(db, map[string]MediaMeshNode{
		"AA": {Mode: "rx", Source: "relayed", LastSeen: "2026-12-07T10:00:00Z"},
		"bb": {Mode: "off", Source: "status", LastSeen: "2026-12-08T10:00:00Z"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := noteMMRepeaters(db, map[string]MediaMeshNode{
		"aa": {Mode: "rxtx", Source: "status", Radio: "911.15,250,7,5", LastSeen: "2026-12-08T09:00:00Z"},
	}); err != nil {
		t.Fatal(err)
	}
	// an older sighting changes nothing but first_seen
	if err := noteMMRepeaters(db, map[string]MediaMeshNode{
		"aa": {Mode: "rx", Source: "heard", LastSeen: "2026-12-01T09:00:00Z"},
	}); err != nil {
		t.Fatal(err)
	}
	seen, err := seenMMRepeaters(db, "2026-11-01T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 1 {
		t.Fatalf("%+v", seen)
	}
	r := seen[0]
	if r.PK != "aa" || r.FirstSeen != "2026-12-01T09:00:00Z" || r.LastSeen != "2026-12-08T09:00:00Z" || r.Source != "status" || r.Mode != "rxtx" || r.Radio != "911.15,250,7,5" {
		t.Fatalf("%+v", r)
	}
}

// Gone quiet: noted and not counted now, stopped counting in the last week,
// most recently dropped first; hidden ones left out;
// an off mark and when the node was last heard at all are said.
func TestQuietRepeaters(t *testing.T) {
	seen := []mmSeenRepeater{
		{PK: "aa", FirstSeen: "2026-11-01T00:00:00Z", LastSeen: "2026-12-06T00:00:00Z", Source: "relayed", Mode: "rx"},
		{PK: "bb", FirstSeen: "2026-11-01T00:00:00Z", LastSeen: "2026-12-08T00:00:00Z", Source: "status", Mode: "rxtx"},
		{PK: "cc", FirstSeen: "2026-11-01T00:00:00Z", LastSeen: "2026-12-09T00:00:00Z", Source: "status", Mode: "rxtx"}, // counted
		{PK: "dd", FirstSeen: "2026-11-01T00:00:00Z", LastSeen: "2026-12-07T00:00:00Z", Source: "heard", Mode: "rx"},
		{PK: "ee", FirstSeen: "2026-11-01T00:00:00Z", LastSeen: "2026-11-25T00:00:00Z", Source: "heard", Mode: "rx"}, // stopped counting Dec 2: over a week ago    // hidden
	}
	heard := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	names := map[string]nodeInfo{"aa": {Name: "Alley Cat", Role: "repeater", Lat: 47.6, Lon: -122.3, LastSeen: heard}}
	marks := map[string]MediaMeshNode{"bb": {Mode: "off", Source: "status", LastSeen: "2026-12-08T12:00:00Z"}}
	out := quietRepeaters(seen, func(pk string) bool { return pk == "cc" }, func(pk string) bool { return pk == "dd" }, marks, names, heard)
	if len(out) != 2 {
		t.Fatalf("%+v", out)
	}
	if out[0].PublicKey != "bb" || !out[0].Off || out[0].HeardAt != "" || out[0].DroppedAt != "2026-12-08T12:00:00Z" {
		t.Fatalf("newest first, off: %+v", out[0])
	}
	if q := out[1]; q.PublicKey != "aa" || q.Name != "Alley Cat" || q.HeardAt != "2026-12-09T12:00:00Z" || q.Lat == nil || q.Off || q.Source != "relayed" || q.DroppedAt != "2026-12-08T00:00:00Z" {
		t.Fatalf("%+v", q)
	}
}

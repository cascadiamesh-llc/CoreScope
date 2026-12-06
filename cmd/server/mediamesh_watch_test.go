package main

import "testing"

// The last hop an observer heard is watched; the hops before it only relayed.
func TestTallyWatch(t *testing.T) {
	txs := [][]watchObs{
		{{Observer: "O1", Path: []string{"AA11", "BB22"}}, {Observer: "o2", Path: []string{"aa11", "cc33"}}},
		{{Observer: "o1", Path: []string{"AA11", "BB22", "dd"}}}, // a one-byte hash names nobody
		{{Observer: "o3", Path: []string{"aa11"}}},
	}
	got := tallyWatch(txs)
	if a := got["aa11"]; a == nil || a.Relayed != 3 || a.Watched != 1 || !a.Observers["o3"] || len(a.Observers) != 1 {
		t.Fatalf("aa11 %+v", a)
	}
	if b := got["bb22"]; b == nil || b.Relayed != 2 || b.Watched != 1 || !b.Observers["o1"] {
		t.Fatalf("bb22 %+v", b)
	}
	if c := got["cc33"]; c == nil || c.Relayed != 1 || c.Watched != 1 {
		t.Fatalf("cc33 %+v", c)
	}
	if _, ok := got["dd"]; ok {
		t.Fatal("a one-byte hash counted")
	}
}

// Beside the repeater with the most unseen within earshot, its own and its
// neighbours'.
func TestBestWatchSpot(t *testing.T) {
	reps := []WatchRepeater{
		{PublicKey: "a", Name: "Alone", Lat: 47.0, Lon: -122.0, Unseen: 30},
		{PublicKey: "b", Name: "B", Lat: 47.60, Lon: -122.30, Unseen: 20},
		{PublicKey: "c", Name: "C", Lat: 47.62, Lon: -122.32, Unseen: 15},
		{PublicKey: "d", Name: "Watched", Lat: 47.61, Lon: -122.31, Unseen: 0},
		{PublicKey: "e", Name: "Nowhere", Unseen: 99},
	}
	s := bestWatchSpot(reps)
	if s == nil || s.Unseen != 35 || len(s.Covers) != 2 || s.Covers[0] != "B" {
		t.Fatalf("%+v", s)
	}
	if bestWatchSpot([]WatchRepeater{{PublicKey: "x", Lat: 47, Lon: -122}}) != nil {
		t.Fatal("nothing unseen: no spot")
	}
}

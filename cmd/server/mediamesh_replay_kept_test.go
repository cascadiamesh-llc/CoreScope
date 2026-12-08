package main

import "testing"

// Before the analyzer's memory, the kept clips stand in: one event per piece
// the far end heard, spread from its first piece to its last; none twice.
func TestKeptReplayEvents(t *testing.T) {
	clips := []MediaMeshClip{
		{SID: "aa", Kind: "photo", Total: 4, Path: []string{"1EA5", "FC1C"}, Observer: "OBS1", ObsName: "Obs",
			FirstAt: "2026-12-08T04:00:00Z", LastAt: "2026-12-08T04:00:30Z", HeardIdx: []int{0, 1, 3}},
		{SID: "bb", Kind: "voice", Total: 2, Path: []string{"1EA5"}, FirstAt: "2026-12-08T05:00:00Z", LastAt: "2026-12-08T05:00:04Z"},
		{SID: "cc", Kind: "photo", Total: 17, Path: nil, FirstAt: "2026-12-08T06:00:00Z"},                                             // never crossed
		{SID: "dd", Kind: "photo", Total: 3, Path: []string{"1EA5"}, FirstAt: "2026-12-08T16:59:00Z", LastAt: "2026-12-08T17:01:00Z"}, // reaches into memory
		{SID: "ee", Kind: "photo", Total: 3, Path: []string{"1EA5"}, FirstAt: "2026-12-06T16:59:00Z"},                                 // before the window
	}
	ev := keptReplayEvents(clips, "2026-12-07T17:00:00Z", "2026-12-08T17:00:00Z")
	if len(ev) != 5 {
		t.Fatalf("%d events: %+v", len(ev), ev)
	}
	if e := ev[0]; !e.Kept || e.SID != "aa" || *e.Index != 0 || e.TS != "2026-12-08T04:00:00Z" || e.Observer != "OBS1" || len(e.Path) != 2 || e.Type != "GRP_DATA" {
		t.Fatalf("%+v", e)
	}
	if e := ev[1]; *e.Index != 1 || e.TS != "2026-12-08T04:00:15Z" {
		t.Fatalf("%+v", e)
	}
	if e := ev[2]; *e.Index != 3 || e.TS != "2026-12-08T04:00:30Z" || e.Hash != "aa:3" {
		t.Fatalf("%+v", e)
	}
	if e := ev[4]; e.SID != "bb" || e.Kind != "voice" || *e.Index != 1 || e.TS != "2026-12-08T05:00:04Z" {
		t.Fatalf("pieces not known: every one: %+v", e)
	}
}

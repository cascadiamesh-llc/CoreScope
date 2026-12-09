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
	ev := keptReplayEvents(clips, "2026-12-07T17:00:00Z", "2026-12-08T17:00:00Z", nil)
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

// A clip whose flight recorder is kept replays packet by packet, each along
// the longest route it was heard by, when first heard; parity and repair
// pieces too; a packet heard by no repeater is left out.
func TestKeptReplayEventsFromClipLog(t *testing.T) {
	clips := []MediaMeshClip{
		{SID: "aa", Kind: "photo", Total: 2, Path: []string{"1EA5", "FC1C"}, Observer: "OBS1",
			FirstAt: "2026-12-08T04:00:00Z", LastAt: "2026-12-08T04:00:30Z"},
		{SID: "bb", Kind: "voice", Total: 2, Path: []string{"1EA5"}, FirstAt: "2026-12-08T05:00:00Z", LastAt: "2026-12-08T05:00:04Z"},
	}
	logs := map[string]*MediaMeshClipLog{
		"aa": {SID: "aa", Pieces: []MediaMeshClipPiece{
			{Index: 0, Hash: "h0", Heard: []MediaMeshClipHeard{
				{Observer: "OBS1", At: "2026-12-08T04:00:02Z", Path: []string{"1EA5", "FC1C"}},
				{Observer: "OBS2", At: "2026-12-08T04:00:01Z", Path: []string{"7E76"}},
				{Observer: "OBS3", At: "2026-12-08T04:00:05Z", Path: []string{"7E76", "190A", "ACAB"}},
			}},
			{Index: 1, Hash: "h1", Heard: []MediaMeshClipHeard{{Observer: "OBS2", At: "2026-12-08T04:00:09Z", Path: []string{"7E76"}}}},
			{Parity: true, Index: 0, Hash: "h2", Heard: []MediaMeshClipHeard{{Observer: "OBS1", At: "2026-12-08T04:00:20Z", Path: []string{"1EA5", "DBC8"}}}},
			{Index: 1, Hash: "h3", Heard: []MediaMeshClipHeard{{Observer: "OBS1", At: "2026-12-08T04:00:25Z", Path: []string{}}}},
		}},
	}
	asked := []string{}
	logOf := func(sid string) *MediaMeshClipLog { asked = append(asked, sid); return logs[sid] }
	ev := keptReplayEvents(clips, "2026-12-07T17:00:00Z", "2026-12-08T17:00:00Z", logOf)
	if len(asked) != 2 {
		t.Fatalf("asked for %v", asked)
	}
	// aa: three packets from its log; bb: no log, its two pieces spread out
	if len(ev) != 5 {
		t.Fatalf("%d events: %+v", len(ev), ev)
	}
	if e := ev[0]; e.Hash != "h0" || e.TS != "2026-12-08T04:00:01Z" || e.Observer != "OBS3" || len(e.Path) != 3 || e.Path[2] != "ACAB" || !e.Kept || e.SID != "aa" {
		t.Fatalf("first heard, longest route: %+v", e)
	}
	if e := ev[1]; e.Hash != "h1" || e.Observer != "OBS2" || e.Path[0] != "7E76" || *e.Index != 1 {
		t.Fatalf("its own route: %+v", e)
	}
	if e := ev[2]; e.Hash != "h2" || !e.Parity || e.Path[1] != "DBC8" {
		t.Fatalf("parity piece: %+v", e)
	}
	if e := ev[3]; e.SID != "bb" || e.Hash != "bb:0" {
		t.Fatalf("no log: the old way: %+v", e)
	}
}

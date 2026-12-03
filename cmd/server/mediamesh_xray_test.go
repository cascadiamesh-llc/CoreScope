package main

import (
	"testing"
	"time"
)

func TestXrayLinks(t *testing.T) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	nodes := map[string]nodeInfo{
		"aa11": {PublicKey: "aa11", Name: "Me", Lat: 47.50, Lon: -122.26, HasGPS: true},
		"bb22": {PublicKey: "bb22", Name: "North", Role: "repeater", Lat: 47.60, Lon: -122.30, HasGPS: true},
		"cc33": {PublicKey: "cc33", Name: "Few readings", Lat: 47.55, Lon: -122.20, HasGPS: true},
		"dd44": {PublicKey: "dd44", Name: "No place", HasGPS: false},
		"ee55": {PublicKey: "ee55", Name: "Placed by name", Lat: 47.4, Lon: -122.3, HasGPS: true, GuessedPlace: "Renton"},
		"ff66": {PublicKey: "ff66", Name: "Too far", Lat: 48.5, Lon: -122.3, HasGPS: true},
		"ab77": {PublicKey: "ab77", Name: "Heard by it", Lat: 47.45, Lon: -122.35, HasGPS: true},
	}
	edge := func(a, b string, snrs []float64, obs ...string) *NeighborEdge {
		e := &NeighborEdge{NodeA: a, NodeB: b, Count: 10 * len(snrs), LastSeen: now, Observers: map[string]bool{}}
		for _, v := range snrs {
			e.SNRSum += v
			e.SNRCount++
		}
		for _, o := range obs {
			e.Observers[o] = true
		}
		return e
	}
	edges := []*NeighborEdge{
		edge("aa11", "bb22", []float64{4, 6, 8, 10}, "bb22"),
		edge("cc33", "aa11", []float64{1, 2}, "aa11"),
		edge("aa11", "dd44", []float64{1, 2, 3}, "aa11"),
		edge("aa11", "ee55", []float64{1, 2, 3}, "aa11"),
		edge("aa11", "ff66", []float64{1, 2, 3}, "aa11"),
		edge("ab77", "aa11", []float64{-3, -5, -7}, "aa11", "ab77"),
		{NodeA: "aa11", NodeB: "", Ambiguous: true, SNRSum: 9, SNRCount: 9},
	}
	got := xrayLinks("AA11", edges, nodes)
	if len(got) != 2 {
		t.Fatalf("want North and Heard by it, got %+v", got)
	}
	if got[0].Name != "North" || got[0].SNR != 7 || got[0].Samples != 4 || got[0].HeardBy != "them" || got[0].Packets != 40 {
		t.Fatalf("North: %+v", got[0])
	}
	if got[1].Name != "Heard by it" || got[1].SNR != -5 || got[1].HeardBy != "both" {
		t.Fatalf("second: %+v", got[1])
	}
	if got[0].KM < 11 || got[0].KM > 12 {
		t.Fatalf("km: %v", got[0].KM)
	}
	if l := xrayLinks("dd44", edges, nodes); len(l) != 0 {
		t.Fatalf("no place, no links: %+v", l)
	}
}

package main

// Antenna X-ray (docs/mediamesh-xray.md): every link a repeater has, with
// where the other end is and how strong it was heard, so the page can draw
// how the repeater's antenna really hears in each direction. It comes from
// the neighbour graph: an edge carries an SNR when one end is an observer,
// so it's either what the repeater heard (it's an observer) or how an
// observer heard it. Radio2 shares the antenna with the main mesh, so all
// of a repeater's links count.

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
)

// XrayLink is one neighbour with a position and an SNR.
type XrayLink struct {
	PublicKey string  `json:"public_key"`
	Name      string  `json:"name"`
	Role      string  `json:"role"`
	Lat       float64 `json:"lat"`
	Lon       float64 `json:"lon"`
	KM        float64 `json:"km"`
	SNR       float64 `json:"snr"`
	Samples   int     `json:"samples"`
	Packets   int     `json:"packets"`
	// HeardBy: "it" (the repeater heard them), "them" (an observer at the
	// other end heard it) or "both".
	HeardBy  string `json:"heard_by"`
	LastSeen string `json:"last_seen"`
}

const (
	xrayMinSamples = 3    // SNR readings before a link counts
	xrayMaxKM      = 60.0 // as far as the terrain is loaded
	xrayMinKM      = 0.1
)

// xrayLinks: the links of pk worth drawing, strongest evidence first.
func xrayLinks(pk string, edges []*NeighborEdge, nodes map[string]nodeInfo) []XrayLink {
	pk = strings.ToLower(pk)
	me, ok := nodes[pk]
	if !ok || !me.HasGPS || (me.Lat == 0 && me.Lon == 0) {
		return []XrayLink{}
	}
	seen := map[string]int{}
	out := []XrayLink{}
	for _, e := range edges {
		if e == nil || e.Ambiguous || e.NodeB == "" || e.SNRCount < xrayMinSamples {
			continue
		}
		other := strings.ToLower(e.NodeA)
		if other == pk {
			other = strings.ToLower(e.NodeB)
		}
		if other == pk || other == "" {
			continue
		}
		n, ok := nodes[other]
		if !ok || !n.HasGPS || (n.Lat == 0 && n.Lon == 0) || n.GuessedPlace != "" {
			continue
		}
		km := haversineKm(me.Lat, me.Lon, n.Lat, n.Lon)
		if km < xrayMinKM || km > xrayMaxKM {
			continue
		}
		heard := ""
		for o := range e.Observers {
			switch strings.ToLower(o) {
			case pk:
				if heard == "them" {
					heard = "both"
				} else if heard == "" {
					heard = "it"
				}
			case other:
				if heard == "it" {
					heard = "both"
				} else if heard == "" {
					heard = "them"
				}
			}
		}
		l := XrayLink{
			PublicKey: other, Name: n.Name, Role: n.Role, Lat: n.Lat, Lon: n.Lon, KM: km,
			SNR: e.AvgSNR(), Samples: e.SNRCount, Packets: e.Count, HeardBy: heard,
			LastSeen: e.LastSeen.UTC().Format("2006-01-02T15:04:05Z"),
		}
		// one edge per pair, but keep the better-measured if two show up
		if i, dup := seen[other]; dup {
			if l.Samples > out[i].Samples {
				out[i] = l
			}
			continue
		}
		seen[other] = len(out)
		out = append(out, l)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Samples != out[j].Samples {
			return out[i].Samples > out[j].Samples
		}
		return out[i].PublicKey < out[j].PublicKey
	})
	return out
}

// GET /api/analytics/mediamesh/xray?pk=<public key>
func (s *Server) handleMediaMeshXray(w http.ResponseWriter, r *http.Request) {
	pk := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("pk")))
	if len(pk) < 8 || strings.Trim(pk, "0123456789abcdef") != "" {
		writeError(w, http.StatusBadRequest, "pk: a repeater's public key please")
		return
	}
	if (s.cfg != nil && s.cfg.IsBlacklisted(pk)) || s.isPubkeyHidden(pk) {
		writeError(w, http.StatusNotFound, "Not found")
		return
	}
	nodes := s.buildNodeInfoMap()
	// a prefix is fine when it names one node
	if _, ok := nodes[pk]; !ok {
		match := ""
		for k := range nodes {
			if strings.HasPrefix(k, pk) {
				if match != "" {
					writeError(w, http.StatusBadRequest, "pk: more than one node starts with that")
					return
				}
				match = k
			}
		}
		if match == "" {
			writeError(w, http.StatusNotFound, "Not found")
			return
		}
		pk = match
	}
	var edges []*NeighborEdge
	if g := s.getNeighborGraph(); g != nil {
		edges = g.Neighbors(pk)
	}
	me := nodes[pk]
	links := xrayLinks(pk, edges, nodes)
	kept := links[:0]
	for _, l := range links {
		if (s.cfg != nil && s.cfg.IsBlacklisted(l.PublicKey)) || s.isPubkeyHidden(l.PublicKey) {
			continue
		}
		kept = append(kept, l)
	}
	links = kept
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "public, max-age=300")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"node":  map[string]interface{}{"public_key": pk, "name": me.Name, "lat": me.Lat, "lon": me.Lon, "has_position": me.HasGPS && !(me.Lat == 0 && me.Lon == 0)},
		"links": links,
	})
}

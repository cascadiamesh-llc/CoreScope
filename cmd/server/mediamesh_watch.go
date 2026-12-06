package main

// Unwatched mesh (docs/mediamesh-watch.md): where MediaMesh relays traffic
// that no observer hears first-hand. A flooded packet's path gains each
// repeater's hash as it passes on, so the last hop in what an observer
// heard is the repeater it heard directly; the hops before it were only
// seen second-hand. A repeater whose relays are rarely anyone's last hop is
// one MediaMesh can't see: what happens around it is a guess. And where one
// new observer would hear the most of that.
//
//   GET /api/analytics/mediamesh/watch
//     the last 7 days of radio2: each MediaMesh repeater's relays, how
//     many an observer heard straight from it, and by how many observers;
//     the best spot for a new observer.

import (
	"net/http"
	"sort"
	"strings"
	"time"
)

const (
	watchDays     = 7
	watchEarKM    = 8.0 // as far as an observer up high hears a repeater, roughly
	watchMinHexes = 4   // a one-byte hash names no repeater for sure
)

// watchObs: one observer's hearing of one transmission.
type watchObs struct {
	Observer string
	Path     []string
}

// watchTally: per hop hash, the transmissions it relayed, those an observer
// heard straight from it, and the observers that did.
type watchTally struct {
	Relayed   int
	Watched   int
	Observers map[string]bool
}

// tallyWatch counts each transmission once per hop: relayed when the hop is
// anywhere in any observer's path, watched when it's the last hop of one.
func tallyWatch(txs [][]watchObs) map[string]*watchTally {
	out := map[string]*watchTally{}
	get := func(h string) *watchTally {
		t := out[h]
		if t == nil {
			t = &watchTally{Observers: map[string]bool{}}
			out[h] = t
		}
		return t
	}
	for _, obs := range txs {
		all, last := map[string]bool{}, map[string]map[string]bool{}
		for _, o := range obs {
			for i, h := range o.Path {
				h = strings.ToLower(strings.TrimSpace(h))
				if len(h) < watchMinHexes {
					continue
				}
				all[h] = true
				if i == len(o.Path)-1 {
					if last[h] == nil {
						last[h] = map[string]bool{}
					}
					if o.Observer != "" {
						last[h][strings.ToLower(o.Observer)] = true
					}
				}
			}
		}
		for h := range all {
			t := get(h)
			t.Relayed++
			if ob, ok := last[h]; ok {
				t.Watched++
				for k := range ob {
					t.Observers[k] = true
				}
			}
		}
	}
	return out
}

// WatchRepeater is one MediaMesh repeater's week as the observers saw it.
type WatchRepeater struct {
	PublicKey string  `json:"public_key"`
	Name      string  `json:"name"`
	Lat       float64 `json:"lat,omitempty"`
	Lon       float64 `json:"lon,omitempty"`
	Relayed   int     `json:"relayed"`
	Watched   int     `json:"watched"`
	Unseen    int     `json:"unseen"`
	Observers int     `json:"observers"`
}

// WatchSpot: where a new observer would hear the most nobody hears now.
type WatchSpot struct {
	PublicKey string   `json:"public_key"` // the repeater it's beside
	Name      string   `json:"name"`
	Lat       float64  `json:"lat"`
	Lon       float64  `json:"lon"`
	Unseen    int      `json:"unseen"` // relays a week within earshot nobody heard first-hand
	Covers    []string `json:"covers"` // the repeaters within earshot with some unseen, most first
}

// bestWatchSpot: beside the repeater with the most unseen relays within
// watchEarKM of it, counting its neighbours' too.
func bestWatchSpot(reps []WatchRepeater) *WatchSpot {
	var best *WatchSpot
	for _, c := range reps {
		if c.Lat == 0 && c.Lon == 0 {
			continue
		}
		s := &WatchSpot{PublicKey: c.PublicKey, Name: c.Name, Lat: c.Lat, Lon: c.Lon}
		type near struct {
			name   string
			unseen int
		}
		var ns []near
		for _, r := range reps {
			if r.Unseen <= 0 || (r.Lat == 0 && r.Lon == 0) || haversineKm(c.Lat, c.Lon, r.Lat, r.Lon) > watchEarKM {
				continue
			}
			s.Unseen += r.Unseen
			ns = append(ns, near{r.Name, r.Unseen})
		}
		sort.SliceStable(ns, func(i, j int) bool { return ns[i].unseen > ns[j].unseen })
		for _, n := range ns {
			s.Covers = append(s.Covers, n.name)
		}
		if s.Unseen > 0 && (best == nil || s.Unseen > best.Unseen || (s.Unseen == best.Unseen && s.PublicKey < best.PublicKey)) {
			best = s
		}
	}
	return best
}

// GET /api/analytics/mediamesh/watch
func (s *Server) handleMediaMeshWatch(w http.ResponseWriter, r *http.Request) {
	if s.store == nil {
		writeJSON(w, map[string]interface{}{"days": watchDays, "repeaters": []WatchRepeater{}})
		return
	}
	writeJSON(w, s.store.cachedMediaMesh("mediamesh-watch", func() interface{} {
		now := time.Now().UTC()
		since := now.Add(-watchDays * 24 * time.Hour).Format(time.RFC3339)
		named := s.store.mediaMeshHopNamer(now)
		txs := s.store.watchPaths(since)
		byPK := map[string]*WatchRepeater{}
		observers := map[string]map[string]bool{}
		ambiguous := 0
		for h, t := range tallyWatch(txs) {
			n, amb, ok := named(h)
			if !ok {
				continue
			}
			if amb {
				ambiguous += t.Relayed
				continue
			}
			pk := strings.ToLower(n.PublicKey)
			if s.isPubkeyHidden(pk) || (s.cfg != nil && s.cfg.IsBlacklisted(pk)) {
				continue
			}
			rep := byPK[pk]
			if rep == nil {
				rep = &WatchRepeater{PublicKey: pk, Name: n.Name}
				if n.HasGPS && n.GuessedPlace == "" {
					rep.Lat, rep.Lon = n.Lat, n.Lon
				}
				byPK[pk] = rep
				observers[pk] = map[string]bool{}
			}
			// two hash widths for one repeater: the larger count, not both
			if t.Relayed > rep.Relayed {
				rep.Relayed = t.Relayed
			}
			if t.Watched > rep.Watched {
				rep.Watched = t.Watched
			}
			for o := range t.Observers {
				observers[pk][o] = true
			}
		}
		reps := make([]WatchRepeater, 0, len(byPK))
		relayed, watched := 0, 0
		for pk, rep := range byPK {
			if rep.Watched > rep.Relayed {
				rep.Watched = rep.Relayed
			}
			rep.Unseen = rep.Relayed - rep.Watched
			rep.Observers = len(observers[pk])
			relayed += rep.Relayed
			watched += rep.Watched
			reps = append(reps, *rep)
		}
		sort.Slice(reps, func(i, j int) bool {
			if reps[i].Unseen != reps[j].Unseen {
				return reps[i].Unseen > reps[j].Unseen
			}
			return reps[i].PublicKey < reps[j].PublicKey
		})
		return map[string]interface{}{
			"from": since, "to": now.Format(time.RFC3339), "days": watchDays, "earKm": watchEarKM,
			"relayed": relayed, "watched": watched, "ambiguous": ambiguous,
			"repeaters": reps, "spot": bestWatchSpot(reps),
		}
	}))
}

// watchPaths: each radio2 transmission since `since`, as its radio2
// observers heard it.
func (s *PacketStore) watchPaths(since string) [][]watchObs {
	s.mu.RLock()
	mediaMeshMu.RLock()
	defer mediaMeshMu.RUnlock()
	defer s.mu.RUnlock()
	var out [][]watchObs
	for _, tx := range s.packets {
		if tx == nil || tx.FirstSeen < since {
			continue
		}
		var obs []watchObs
		for _, o := range tx.Observations {
			if o == nil {
				continue
			}
			if _, ok := mediaMeshObs[o.ID]; !ok {
				continue
			}
			if p := parsePathJSON(o.PathJSON); len(p) > 0 {
				obs = append(obs, watchObs{Observer: o.ObserverID, Path: p})
			}
		}
		if len(obs) > 0 {
			out = append(out, obs)
		}
	}
	return out
}

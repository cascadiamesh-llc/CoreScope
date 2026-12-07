package main

// Milestones (docs/mediamesh-milestones.md): records MediaMesh sets, found in
// what the observers heard and kept in the fork's own database
// (mm_milestones, beside the coverage points), so each is celebrated once.
//
//   - hop: a new longest single hop between two MediaMesh repeaters on
//     radio2 (both placed by their own positions), half a kilometre or more
//     past the last;
//   - hops: a clip heard whole over more hops than any before;
//   - day: more clips in a day (Pacific time) than any day before;
//   - place: the first clip heard whole by an observer in a neighbourhood.
//
// The first time each kind is worked out, what's already there is taken as
// the starting point (kept, marked seeded) and not celebrated.
//
//   GET   /api/analytics/mediamesh/milestones
//     { milestones: [{ id, kind, value, at, detail, posted }] (newest first,
//       seeded ones left out), records: { kind: { value, at, detail } },
//       near: [{ kind, best, record, detail }] (this week's best against the
//       record, for the records it hasn't beaten) }
//   PATCH /api/analytics/mediamesh/milestones  (the team) { id, posted }

import (
	"database/sql"
	"encoding/json"
	"io"
	"log"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	milestoneHopStepKM = 0.5
	milestonesShown    = 50
)

var milestonesMu sync.Mutex

// Milestone is one record or first.
type Milestone struct {
	ID     string            `json:"id"`
	Kind   string            `json:"kind"`
	Value  float64           `json:"value"`
	At     string            `json:"at"`
	Detail map[string]string `json:"detail,omitempty"`
	Posted string            `json:"posted,omitempty"`
	seeded bool
}

// milestoneCand: a value found this run, with when and what.
type milestoneCand struct {
	value  float64
	at     time.Time
	detail map[string]string
}

func ensureMMMilestones(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS mm_milestones (
		id TEXT PRIMARY KEY, kind TEXT NOT NULL, value REAL NOT NULL, at TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT '{}', seeded INTEGER NOT NULL DEFAULT 0, posted TEXT NOT NULL DEFAULT '');
	CREATE INDEX IF NOT EXISTS mm_milestones_kind ON mm_milestones (kind)`)
	return err
}

func readMilestones(db *sql.DB) ([]Milestone, error) {
	if err := ensureMMMilestones(db); err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT id, kind, value, at, detail, seeded, posted FROM mm_milestones ORDER BY at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Milestone
	for rows.Next() {
		var m Milestone
		var detail string
		var seeded int
		if err := rows.Scan(&m.ID, &m.Kind, &m.Value, &m.At, &detail, &seeded, &m.Posted); err != nil {
			return nil, err
		}
		json.Unmarshal([]byte(detail), &m.Detail)
		m.seeded = seeded != 0
		out = append(out, m)
	}
	return out, rows.Err()
}

// recordOf: the best value of a kind so far (ok false when none).
func recordOf(all []Milestone, kind string) (Milestone, bool) {
	var best Milestone
	ok := false
	for _, m := range all {
		if m.Kind == kind && (!ok || m.Value > best.Value) {
			best, ok = m, true
		}
	}
	return best, ok
}

func addMilestone(db *sql.DB, m Milestone) error {
	d, _ := json.Marshal(m.Detail)
	seeded := 0
	if m.seeded {
		seeded = 1
	}
	_, err := db.Exec(`INSERT OR IGNORE INTO mm_milestones (id, kind, value, at, detail, seeded) VALUES (?, ?, ?, ?, ?, ?)`,
		m.ID, m.Kind, m.Value, m.At, string(d), seeded)
	return err
}

// noteRecord keeps c as a new record of kind when it beats the last by at
// least step (the first one is the starting point, seeded).
func noteRecord(db *sql.DB, all []Milestone, kind string, c *milestoneCand, step float64, id string) error {
	if c == nil || c.value <= 0 {
		return nil
	}
	rec, ok := recordOf(all, kind)
	if ok && c.value < rec.Value+step {
		return nil
	}
	if ok {
		d := map[string]string{"prev": trimFloat(rec.Value)}
		for k, v := range c.detail {
			d[k] = v
		}
		c.detail = d
	}
	return addMilestone(db, Milestone{ID: id, Kind: kind, Value: c.value, At: c.at.UTC().Format(time.RFC3339), Detail: c.detail, seeded: !ok})
}

// longestHop: the longest hop between two placed MediaMesh repeaters in
// these paths. place(hash) gives a hop's name and position (ok false when
// it can't be named for sure or has no position of its own).
func longestHop(paths []watchTimedPath, place func(string) (string, float64, float64, bool)) *milestoneCand {
	var best *milestoneCand
	for _, p := range paths {
		for i := 1; i < len(p.path); i++ {
			an, alat, alon, aok := place(p.path[i-1])
			bn, blat, blon, bok := place(p.path[i])
			if !aok || !bok || an == bn {
				continue
			}
			km := math.Round(haversineKm(alat, alon, blat, blon)*10) / 10
			if best == nil || km > best.value {
				best = &milestoneCand{value: km, at: p.at, detail: map[string]string{"from": an, "to": bn}}
			}
		}
	}
	return best
}

// mostHops: the clip heard whole over the most hops.
func mostHops(clips []MediaMeshClip, nearOf func(string) string) *milestoneCand {
	var best *milestoneCand
	for _, c := range clips {
		if (c.Outcome != "whole" && c.Outcome != "parity") || c.Hops <= 0 {
			continue
		}
		at := parseTimestamp(c.At)
		if best == nil || float64(c.Hops) > best.value || (float64(c.Hops) == best.value && at.Before(best.at)) {
			best = &milestoneCand{value: float64(c.Hops), at: at, detail: map[string]string{"kind": c.Kind, "observer": c.ObsName, "near": nearOf(c.Observer)}}
		}
	}
	return best
}

// firstWholeByPlace: the first clip heard whole in each neighbourhood
// (the first part of the far-end observer's nearest place).
func firstWholeByPlace(clips []MediaMeshClip, nearOf func(string) string) map[string]*milestoneCand {
	out := map[string]*milestoneCand{}
	for _, c := range clips {
		if c.Outcome != "whole" && c.Outcome != "parity" {
			continue
		}
		place := strings.TrimSpace(strings.SplitN(nearOf(c.Observer), ",", 2)[0])
		if place == "" {
			continue
		}
		at := parseTimestamp(c.At)
		if o := out[place]; o == nil || at.Before(o.at) {
			out[place] = &milestoneCand{value: 1, at: at, detail: map[string]string{"place": place, "kind": c.Kind, "observer": c.ObsName}}
		}
	}
	return out
}

// pacific: days are counted in Seattle's time.
func pacific() *time.Location {
	if l, err := time.LoadLocation("America/Los_Angeles"); err == nil {
		return l
	}
	return time.FixedZone("PST", -8*3600)
}

// clipDays: clips announced per day (Pacific), from the kept hours, for
// days before today. The busiest, and today's so far.
func clipDays(db *sql.DB, now time.Time) (best *milestoneCand, today int, err error) {
	loc := pacific()
	rows, err := db.Query(`SELECT t, clips FROM mm_clip_hours`)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	days := map[string]int{}
	for rows.Next() {
		var t string
		var n int
		if rows.Scan(&t, &n) != nil {
			continue
		}
		if ts := parseTimestamp(t); !ts.IsZero() {
			days[ts.In(loc).Format("2006-01-02")] += n
		}
	}
	cur := now.In(loc).Format("2006-01-02")
	for d, n := range days {
		if d == cur {
			today = n
			continue
		}
		if best == nil || n > int(best.value) || (n == int(best.value) && d < best.detail["day"]) {
			at, _ := time.ParseInLocation("2006-01-02", d, loc)
			best = &milestoneCand{value: float64(n), at: at.Add(23*time.Hour + 59*time.Minute), detail: map[string]string{"day": d}}
		}
	}
	return best, today, rows.Err()
}

// watchTimedPath: a path heard on radio2, and when.
type watchTimedPath struct {
	path []string
	at   time.Time
}

// radio2Paths: every path heard on radio2 since `since`.
func (s *PacketStore) radio2Paths(since string) []watchTimedPath {
	s.mu.RLock()
	mediaMeshMu.RLock()
	defer mediaMeshMu.RUnlock()
	defer s.mu.RUnlock()
	var out []watchTimedPath
	for _, tx := range s.packets {
		if tx == nil || tx.FirstSeen < since {
			continue
		}
		for _, o := range tx.Observations {
			if o == nil {
				continue
			}
			if _, ok := mediaMeshObs[o.ID]; !ok {
				continue
			}
			if p := parsePathJSON(o.PathJSON); len(p) > 1 {
				out = append(out, watchTimedPath{path: p, at: parseTimestamp(tx.FirstSeen)})
			}
		}
	}
	return out
}

// hopPlacer: a hop's name and own position, when it names one MediaMesh
// repeater for sure and that repeater sent its position.
func (s *PacketStore) hopPlacer(now time.Time) func(string) (string, float64, float64, bool) {
	named := s.mediaMeshHopNamer(now)
	return func(h string) (string, float64, float64, bool) {
		n, amb, ok := named(h)
		if !ok || amb || !n.HasGPS || n.GuessedPlace != "" || (n.Lat == 0 && n.Lon == 0) {
			return "", 0, 0, false
		}
		name := n.Name
		if name == "" && len(n.PublicKey) >= 8 {
			name = strings.ToUpper(n.PublicKey[:8])
		}
		return name, n.Lat, n.Lon, true
	}
}

// backboneLongest: the longest link in the kept days' backbones, to start
// the hop record from.
func backboneLongest(days []mmDay) *milestoneCand {
	var best *milestoneCand
	for _, d := range days {
		for _, e := range d.Backbone {
			if (e.ALat == 0 && e.ALon == 0) || (e.BLat == 0 && e.BLon == 0) {
				continue
			}
			km := math.Round(haversineKm(e.ALat, e.ALon, e.BLat, e.BLon)*10) / 10
			if best == nil || km > best.value {
				at, _ := time.Parse("2006-01-02", d.Day)
				best = &milestoneCand{value: km, at: at, detail: map[string]string{"from": e.A, "to": e.B}}
			}
		}
	}
	return best
}

// noteMilestonesNow works out today's candidates and keeps what's new.
func (s *Server) noteMilestonesNow(db *sql.DB, clips []MediaMeshClip, now time.Time) {
	milestonesMu.Lock()
	defer milestonesMu.Unlock()
	all, err := readMilestones(db)
	if err != nil {
		log.Printf("[mediamesh] milestones: %v", err)
		return
	}
	nodes := map[string]nodeInfo{}
	if s.store != nil {
		nodes = s.store.mediaMeshNodeInfo()
	}
	nearOf := func(pk string) string { return nodeNear(nodes, pk) }
	has := map[string]bool{}
	for _, m := range all {
		has[m.Kind] = true
	}
	seededPlaces := has["place"]
	// starting out: the kept week of clips and days too, so what was already
	// there isn't celebrated as new
	if !has["place"] || !has["hops"] {
		if kept, err := keptMMClips(db, now.Add(-mmClipKeepDays*24*time.Hour).Format(time.RFC3339)); err == nil && kept != nil {
			clips = append(append([]MediaMeshClip{}, kept.Clips...), clips...)
		}
	}
	if !has["hop"] {
		if days, err := readMMDays(db); err == nil {
			if c := backboneLongest(days); c != nil {
				_ = addMilestone(db, Milestone{ID: "hop:" + trimFloat(c.value), Kind: "hop", Value: c.value, At: c.at.UTC().Format(time.RFC3339), Detail: c.detail, seeded: true})
				all = append(all, Milestone{Kind: "hop", Value: c.value, seeded: true})
			}
		}
	}
	var errs []error
	keep := func(err error) {
		if err != nil {
			errs = append(errs, err)
		}
	}
	if s.store != nil {
		if c := longestHop(s.store.radio2Paths(now.Add(-24*time.Hour).Format(time.RFC3339)), s.store.hopPlacer(now)); c != nil {
			keep(noteRecord(db, all, "hop", c, milestoneHopStepKM, "hop:"+trimFloat(c.value)))
		}
	}
	if c := mostHops(clips, nearOf); c != nil {
		keep(noteRecord(db, all, "hops", c, 1, "hops:"+trimFloat(c.value)))
	}
	if c, _, err := clipDays(db, now); err == nil && c != nil {
		keep(noteRecord(db, all, "day", c, 1, "day:"+c.detail["day"]))
	}
	for place, c := range firstWholeByPlace(clips, nearOf) {
		m := Milestone{ID: "place:" + strings.ToLower(place), Kind: "place", Value: 1, At: c.at.UTC().Format(time.RFC3339), Detail: c.detail, seeded: !seededPlaces}
		keep(addMilestone(db, m))
	}
	if !seededPlaces {
		// nothing heard whole yet anywhere: mark places as begun, so the
		// first ones later are celebrated
		keep(addMilestone(db, Milestone{ID: "place:", Kind: "place", Value: 0, At: now.UTC().Format(time.RFC3339), seeded: true}))
	}
	for _, e := range errs {
		log.Printf("[mediamesh] milestones: %v", e)
	}
}

func trimFloat(v float64) string {
	b, _ := json.Marshal(math.Round(v*10) / 10)
	return string(b)
}

// GET /api/analytics/mediamesh/milestones
func (s *Server) handleMediaMeshMilestones(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	now := time.Now()
	milestonesMu.Lock()
	all, err := readMilestones(st.db)
	var today int
	if err == nil {
		_, today, _ = clipDays(st.db, now)
	}
	milestonesMu.Unlock()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	shown := []Milestone{}
	for i := len(all) - 1; i >= 0 && len(shown) < milestonesShown; i-- {
		if !all[i].seeded && all[i].Value > 0 {
			shown = append(shown, all[i])
		}
	}
	sort.SliceStable(shown, func(i, j int) bool { return shown[i].At > shown[j].At })
	records := map[string]Milestone{}
	for _, k := range []string{"hop", "hops", "day"} {
		if m, ok := recordOf(all, k); ok {
			records[k] = m
		}
	}
	// close to a record: this week's best, where it hasn't beaten it
	near := []map[string]interface{}{}
	week := now.Add(-7 * 24 * time.Hour).Format(time.RFC3339)
	if s.store != nil {
		if rec, ok := records["hop"]; ok {
			if c := longestHop(s.store.radio2Paths(week), s.store.hopPlacer(now)); c != nil && c.value < rec.Value {
				near = append(near, map[string]interface{}{"kind": "hop", "best": c.value, "record": rec.Value, "detail": c.detail})
			}
		}
	}
	if rec, ok := records["day"]; ok && float64(today) < rec.Value {
		near = append(near, map[string]interface{}{"kind": "day", "best": today, "record": rec.Value, "detail": map[string]string{"day": "today"}})
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, map[string]interface{}{"milestones": shown, "records": records, "near": near})
}

// PATCH /api/analytics/mediamesh/milestones (the team): { id, posted }
func (s *Server) handleMediaMeshMilestonesPatch(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	var b struct {
		ID     string `json:"id"`
		Posted bool   `json:"posted"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1024))
	if err != nil || json.Unmarshal(body, &b) != nil || b.ID == "" {
		writeError(w, http.StatusBadRequest, "id please")
		return
	}
	posted := ""
	if b.Posted {
		posted = time.Now().UTC().Format(time.RFC3339)
	}
	milestonesMu.Lock()
	defer milestonesMu.Unlock()
	if err := ensureMMMilestones(st.db); err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	res, err := st.db.Exec(`UPDATE mm_milestones SET posted = ? WHERE id = ? AND seeded = 0`, posted, b.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeError(w, http.StatusNotFound, "no such milestone")
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

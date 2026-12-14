package main

// Gone quiet (docs/mediamesh-quiet.md): MediaMesh repeaters that once counted
// among the overview's repeaters but no longer do, because their MediaMesh
// evidence aged out (7 days; 2 for a mark only from relaying) or they
// reported radio2 off. The ingestor prunes old marks (relayed ones after two
// days), so every few minutes (keepMMClipsLoop) each repeater the analyzer
// knows is noted beside the coverage points (mm_repeaters_seen) and kept
// there; the list is what is noted and not counted now.
//
//   GET /api/analytics/mediamesh/quiet
//     the repeaters that stopped counting in the last mmQuietDays, newest first: when
//     each was last known to run MediaMesh, how, and when the analyzer last
//     heard the node at all (still on the air, or silent everywhere).

import (
	"database/sql"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"
)

const mmQuietDays = 7

func ensureMMRepeatersSeen(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS mm_repeaters_seen (pk TEXT PRIMARY KEY, first_seen TEXT NOT NULL,
		last_seen TEXT NOT NULL, source TEXT NOT NULL, mode TEXT NOT NULL, radio TEXT NOT NULL DEFAULT '')`)
	return err
}

// noteMMRepeaters keeps, for every node with a MediaMesh mark that isn't
// off, when it was first and last known to run MediaMesh, and how.
func noteMMRepeaters(db *sql.DB, marks map[string]MediaMeshNode) error {
	if err := ensureMMRepeatersSeen(db); err != nil {
		return err
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	st, err := tx.Prepare(`INSERT INTO mm_repeaters_seen (pk, first_seen, last_seen, source, mode, radio) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(pk) DO UPDATE SET first_seen = MIN(mm_repeaters_seen.first_seen, excluded.first_seen),
			source = CASE WHEN excluded.last_seen > mm_repeaters_seen.last_seen THEN excluded.source ELSE mm_repeaters_seen.source END,
			mode = CASE WHEN excluded.last_seen > mm_repeaters_seen.last_seen THEN excluded.mode ELSE mm_repeaters_seen.mode END,
			radio = CASE WHEN excluded.last_seen > mm_repeaters_seen.last_seen AND excluded.radio != '' THEN excluded.radio ELSE mm_repeaters_seen.radio END,
			last_seen = MAX(mm_repeaters_seen.last_seen, excluded.last_seen)`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer st.Close()
	for pk, n := range marks {
		if n.Mode == "off" || n.LastSeen == "" || pk == "" {
			continue
		}
		if _, err := st.Exec(strings.ToLower(pk), n.LastSeen, n.LastSeen, n.Source, n.Mode, n.Radio); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// mmSeenRepeater is one row of mm_repeaters_seen.
type mmSeenRepeater struct {
	PK, FirstSeen, LastSeen, Source, Mode, Radio string
}

func seenMMRepeaters(db *sql.DB, since string) ([]mmSeenRepeater, error) {
	if err := ensureMMRepeatersSeen(db); err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT pk, first_seen, last_seen, source, mode, radio FROM mm_repeaters_seen WHERE last_seen >= ?`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []mmSeenRepeater
	for rows.Next() {
		var r mmSeenRepeater
		if err := rows.Scan(&r.PK, &r.FirstSeen, &r.LastSeen, &r.Source, &r.Mode, &r.Radio); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// MediaMeshQuietRepeater is a repeater that once counted and no longer does.
type MediaMeshQuietRepeater struct {
	PublicKey string   `json:"public_key"`
	Name      string   `json:"name,omitempty"`
	Role      string   `json:"role,omitempty"`
	Near      string   `json:"near,omitempty"`
	Lat       *float64 `json:"lat,omitempty"`
	Lon       *float64 `json:"lon,omitempty"`
	// when it was first and last known to run MediaMesh, and how
	FirstSeen string `json:"first_seen"`
	LastSeen  string `json:"last_seen"`
	Source    string `json:"source"`
	Mode      string `json:"mode"`
	Radio     string `json:"radio,omitempty"`
	// Off: it has since reported radio2 off
	Off bool `json:"off,omitempty"`
	// HeardAt: when the analyzer last heard the node at all, on any radio
	HeardAt string `json:"heard_at,omitempty"`
	// DroppedAt: when it stopped counting: when it reported radio2 off, or
	// when its last sign aged out (2 days for a relayed one, else 7)
	DroppedAt string `json:"dropped_at"`
	// RelayedWeek: MediaMesh packets it relayed in the last week
	RelayedWeek int `json:"media_relayed_7d,omitempty"`
}

// MediaMeshQuiet is /api/analytics/mediamesh/quiet.
type MediaMeshQuiet struct {
	Days      int                      `json:"days"`
	Counted   int                      `json:"counted"` // repeaters counted now
	Repeaters []MediaMeshQuietRepeater `json:"repeaters"`
}

// mmDroppedAt: when a noted repeater stopped counting: when it reported
// radio2 off (off is that mark), or when its last sign aged out.
func mmDroppedAt(r mmSeenRepeater, off *MediaMeshNode) (time.Time, bool) {
	if off != nil {
		if t, err := time.Parse(time.RFC3339, off.LastSeen); err == nil {
			return t, true
		}
	}
	t, err := time.Parse(time.RFC3339, r.LastSeen)
	if err != nil {
		return time.Time{}, false
	}
	if r.Source == "relayed" {
		return t.Add(mediaMeshRelayedWindow), true
	}
	return t.Add(mediaMeshEvidenceWindow), true
}

// quietRepeaters: the noted repeaters with no current mark (counted reports
// whether a node is counted now) that stopped counting in the last
// mmQuietDays before now, most recently dropped first.
func quietRepeaters(seen []mmSeenRepeater, counted func(pk string) bool, hidden func(pk string) bool,
	marks map[string]MediaMeshNode, names map[string]nodeInfo, now time.Time) []MediaMeshQuietRepeater {
	out := []MediaMeshQuietRepeater{}
	for _, r := range seen {
		pk := strings.ToLower(r.PK)
		if counted(pk) || hidden(pk) {
			continue
		}
		var off *MediaMeshNode
		if m, ok := marks[pk]; ok && m.Mode == "off" {
			off = &m
		}
		dropped, ok := mmDroppedAt(r, off)
		if !ok || now.Sub(dropped) > mmQuietDays*24*time.Hour {
			continue
		}
		if dropped.After(now) {
			dropped = now
		}
		q := MediaMeshQuietRepeater{PublicKey: pk, FirstSeen: r.FirstSeen, LastSeen: r.LastSeen, Source: r.Source, Mode: r.Mode, Radio: r.Radio,
			Off: off != nil, DroppedAt: dropped.UTC().Format(time.RFC3339)}
		if info, ok := names[pk]; ok {
			q.Name, q.Role = info.Name, info.Role
			if !info.LastSeen.IsZero() {
				q.HeardAt = info.LastSeen.UTC().Format(time.RFC3339)
			}
			if !(info.Lat == 0 && info.Lon == 0) && info.GuessedPlace == "" {
				lat, lon := info.Lat, info.Lon
				q.Lat, q.Lon = &lat, &lon
			}
		}
		q.Near = nodeNear(names, pk)
		q.RelayedWeek = mediaMeshNodeStatOf(pk).Relayed7d
		out = append(out, q)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].DroppedAt != out[j].DroppedAt {
			return out[i].DroppedAt > out[j].DroppedAt
		}
		return out[i].PublicKey < out[j].PublicKey
	})
	return out
}

// noteMMRepeatersNow notes the repeaters the analyzer knows now.
func noteMMRepeatersNow(db *sql.DB) {
	p := mediaMeshNodes.Load()
	if p == nil || len(*p) == 0 {
		return
	}
	if err := noteMMRepeaters(db, *p); err != nil {
		log.Printf("[mediamesh] noting repeaters: %v", err)
	}
}

// GET /api/analytics/mediamesh/quiet
func (s *Server) handleMediaMeshQuiet(w http.ResponseWriter, r *http.Request) {
	empty := &MediaMeshQuiet{Days: mmQuietDays, Repeaters: []MediaMeshQuietRepeater{}}
	if s.store == nil {
		writeJSON(w, empty)
		return
	}
	writeJSON(w, s.store.cachedMediaMesh("mediamesh-quiet", func() interface{} {
		st, _ := s.coveragePoints()
		if st == nil {
			return empty
		}
		now := time.Now().UTC()
		// note what's known now first, so a fresh analyzer lists them at once
		noteMMRepeatersNow(st.db)
		// a sign up to 7 days old still counts, so look that much further back
		seen, err := seenMMRepeaters(st.db, now.Add(-mmQuietDays*24*time.Hour-mediaMeshEvidenceWindow).Format(time.RFC3339))
		if err != nil {
			return empty
		}
		names := s.store.mediaMeshNodeInfo()
		marks := map[string]MediaMeshNode{}
		if p := mediaMeshNodes.Load(); p != nil {
			marks = *p
		}
		out := &MediaMeshQuiet{Days: mmQuietDays, Counted: len(s.store.mediaMeshRepeaters(now, names))}
		out.Repeaters = quietRepeaters(seen,
			func(pk string) bool { return nodeMediaMeshAt(pk, now) != nil },
			func(pk string) bool { return s.isPubkeyHidden(pk) || (s.cfg != nil && s.cfg.IsBlacklisted(pk)) },
			marks, names, now)
		return out
	}))
}

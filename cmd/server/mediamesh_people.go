package main

// Who's out there (docs/mediamesh-people.md): how many people use MediaMesh
// each week, and how many of them are new. Two kinds are counted:
//
//   - senders: whoever announced a photo, video or voice clip on a channel
//     the analyzer reads, by the name the channel message carries;
//   - helpers: radios that shared delivery receipts or coverage points, by
//     the key they signed them with.
//
// Neither name nor key is kept: each is kept only as a salted hash (the salt
// is random and stays in this database) beside the weeks it was seen, so a
// week's count and who is new can be worked out and nothing more. Kept in
// the fork's own database (mediamesh-coverage.db), never the analyzer's.
//
//   GET /api/analytics/mediamesh/people
//     { weeks: [{ week (Monday, UTC), senders, newSenders, helpers,
//       newHelpers }], sendersFrom, helpersFrom, everSenders, everHelpers,
//       cameBack: { of, n } }

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	peopleWeeksShown = 26
	peopleBackfill   = 26 * 7 * 24 * time.Hour
)

var peopleMu sync.Mutex

// personSeen is someone seen at a time: a sender's name or a radio's key.
type personSeen struct {
	id string
	at time.Time
}

// PeopleWeek is one week's counts.
type PeopleWeek struct {
	Week       string `json:"week"`
	Senders    int    `json:"senders"`
	NewSenders int    `json:"newSenders"`
	Helpers    int    `json:"helpers"`
	NewHelpers int    `json:"newHelpers"`
}

func ensureMMPeople(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS mm_people_salt (v TEXT NOT NULL);
	CREATE TABLE IF NOT EXISTS mm_people (who TEXT NOT NULL, kind TEXT NOT NULL, week TEXT NOT NULL, PRIMARY KEY (who, kind, week))`)
	return err
}

// weekOf: the Monday (UTC) that starts t's week, as YYYY-MM-DD.
func weekOf(t time.Time) string {
	t = t.UTC()
	d := (int(t.Weekday()) + 6) % 7 // days since Monday
	return time.Date(t.Year(), t.Month(), t.Day()-d, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
}

// peopleSalt: this database's salt, made the first time it's asked for.
func peopleSalt(db *sql.DB) (string, error) {
	if err := ensureMMPeople(db); err != nil {
		return "", err
	}
	var v string
	err := db.QueryRow(`SELECT v FROM mm_people_salt LIMIT 1`).Scan(&v)
	if err == nil && v != "" {
		return v, nil
	}
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	v = hex.EncodeToString(b)
	if _, err := db.Exec(`INSERT INTO mm_people_salt (v) VALUES (?)`, v); err != nil {
		return "", err
	}
	return v, nil
}

// whoHash: what's kept of a name or key.
func whoHash(salt, kind, id string) string {
	sum := sha256.Sum256([]byte(salt + "|" + kind + "|" + strings.ToLower(strings.TrimSpace(id))))
	return hex.EncodeToString(sum[:16])
}

// notePeople keeps who was seen in which week.
func notePeople(db *sql.DB, salt, kind string, seen []personSeen) error {
	if len(seen) == 0 {
		return nil
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	st, err := tx.Prepare(`INSERT OR IGNORE INTO mm_people (who, kind, week) VALUES (?, ?, ?)`)
	if err != nil {
		return err
	}
	defer st.Close()
	for _, p := range seen {
		if strings.TrimSpace(p.id) == "" || p.at.IsZero() {
			continue
		}
		if _, err := st.Exec(whoHash(salt, kind, p.id), kind, weekOf(p.at)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// readPeople: the last n weeks to now (empty weeks too), the first week
// each kind was counted, how many of each kind ever, and of the senders new
// in the 8 weeks before this one, how many sent again the week after.
func readPeople(db *sql.DB, n int, now time.Time) (map[string]interface{}, error) {
	if err := ensureMMPeople(db); err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT p.week, p.kind, COUNT(*),
		SUM(CASE WHEN p.week = (SELECT MIN(q.week) FROM mm_people q WHERE q.who = p.who AND q.kind = p.kind) THEN 1 ELSE 0 END)
		FROM mm_people p GROUP BY p.week, p.kind`)
	if err != nil {
		return nil, err
	}
	byWeek := map[string]*PeopleWeek{}
	from := map[string]string{}
	for rows.Next() {
		var week, kind string
		var c, nw int
		if err := rows.Scan(&week, &kind, &c, &nw); err != nil {
			rows.Close()
			return nil, err
		}
		w := byWeek[week]
		if w == nil {
			w = &PeopleWeek{Week: week}
			byWeek[week] = w
		}
		if kind == "sender" {
			w.Senders, w.NewSenders = c, nw
		} else {
			w.Helpers, w.NewHelpers = c, nw
		}
		if from[kind] == "" || week < from[kind] {
			from[kind] = week
		}
	}
	rows.Close()
	weeks := make([]PeopleWeek, 0, n)
	start, _ := time.Parse("2006-01-02", weekOf(now))
	for i := n - 1; i >= 0; i-- {
		k := start.AddDate(0, 0, -7*i).Format("2006-01-02")
		if w := byWeek[k]; w != nil {
			weeks = append(weeks, *w)
		} else {
			weeks = append(weeks, PeopleWeek{Week: k})
		}
	}
	ever := map[string]int{}
	er, err := db.Query(`SELECT kind, COUNT(DISTINCT who) FROM mm_people GROUP BY kind`)
	if err == nil {
		for er.Next() {
			var kind string
			var c int
			if er.Scan(&kind, &c) == nil {
				ever[kind] = c
			}
		}
		er.Close()
	}
	// came back: senders first seen in the 8 weeks before this one (so their
	// next week is over or under way), seen again the week after
	thisWeek := weekOf(now)
	lo := start.AddDate(0, 0, -7*8).Format("2006-01-02")
	var of, back int
	cr, err := db.Query(`SELECT who, MIN(week) AS first FROM mm_people WHERE kind = 'sender' GROUP BY who HAVING first >= ? AND first < ?`, lo, thisWeek)
	if err == nil {
		type firstSeen struct{ who, week string }
		var fs []firstSeen
		for cr.Next() {
			var f firstSeen
			if cr.Scan(&f.who, &f.week) == nil {
				fs = append(fs, f)
			}
		}
		cr.Close()
		for _, f := range fs {
			t, _ := time.Parse("2006-01-02", f.week)
			next := t.AddDate(0, 0, 7).Format("2006-01-02")
			if next == thisWeek && now.Sub(t.AddDate(0, 0, 7)) < 72*time.Hour {
				continue // too early in the week after to say
			}
			of++
			var x int
			if db.QueryRow(`SELECT 1 FROM mm_people WHERE who = ? AND kind = 'sender' AND week = ?`, f.who, next).Scan(&x) == nil {
				back++
			}
		}
	}
	return map[string]interface{}{
		"weeks": weeks, "sendersFrom": from["sender"], "helpersFrom": from["helper"],
		"everSenders": ever["sender"], "everHelpers": ever["helper"],
		"cameBack": map[string]int{"of": of, "n": back},
	}, nil
}

// clipSender: who sent a channel message, from its decoded fields.
func clipSender(d map[string]interface{}) string {
	if s, _ := d["sender"].(string); strings.TrimSpace(s) != "" {
		return strings.TrimSpace(s)
	}
	text, _ := d["text"].(string)
	if i := strings.Index(text, ": "); i > 0 && i < 50 {
		return strings.TrimSpace(text[:i])
	}
	return ""
}

// mediaMeshAnnouncers: who announced a clip since `since`, and when.
func (s *PacketStore) mediaMeshAnnouncers(since string) []personSeen {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []personSeen
	for _, tx := range s.byPayloadType[PayloadGRP_TXT] {
		if tx == nil || tx.FirstSeen < since {
			continue
		}
		d := tx.ParsedDecoded()
		text, _ := d["text"].(string)
		if _, ok := parseMediaClipAnnouncement(text); !ok {
			continue
		}
		if who := clipSender(d); who != "" {
			out = append(out, personSeen{id: who, at: parseTimestamp(tx.FirstSeen)})
		}
	}
	return out
}

// helpersSince: radios that sent receipts or coverage points since t, once
// per radio and week.
func helpersSince(db *sql.DB, t time.Time) ([]personSeen, error) {
	var out []personSeen
	// 4 days: the unix epoch was a Thursday, so this lines weeks up on Mondays
	for _, q := range []string{
		`SELECT radio, MIN(at) FROM receipts WHERE at >= ? GROUP BY radio, (at - 345600) / 604800`,
		`SELECT radio, MIN(t) FROM points WHERE t >= ? GROUP BY radio, (t - 345600) / 604800`,
	} {
		rows, err := db.Query(q, t.Unix())
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var radio string
			var at int64
			if rows.Scan(&radio, &at) == nil {
				out = append(out, personSeen{id: radio, at: time.Unix(at, 0)})
			}
		}
		rows.Close()
	}
	return out, nil
}

// notePeopleNow keeps the last day's senders and helpers (helpers from
// further back when backfill is set).
func (s *Server) notePeopleNow(db *sql.DB, now time.Time, backfill bool) {
	peopleMu.Lock()
	defer peopleMu.Unlock()
	salt, err := peopleSalt(db)
	if err != nil {
		log.Printf("[mediamesh] people: %v", err)
		return
	}
	if s.store != nil {
		if err := notePeople(db, salt, "sender", s.store.mediaMeshAnnouncers(now.Add(-24*time.Hour).Format(time.RFC3339))); err != nil {
			log.Printf("[mediamesh] people: senders: %v", err)
		}
	}
	back := 8 * 24 * time.Hour
	if backfill {
		back = peopleBackfill
	}
	h, err := helpersSince(db, now.Add(-back))
	if err == nil {
		err = notePeople(db, salt, "helper", h)
	}
	if err != nil {
		log.Printf("[mediamesh] people: helpers: %v", err)
	}
}

// GET /api/analytics/mediamesh/people
func (s *Server) handleMediaMeshPeople(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	peopleMu.Lock()
	out, err := readPeople(st.db, peopleWeeksShown, time.Now())
	peopleMu.Unlock()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	w.Header().Set("Cache-Control", "public, max-age=300")
	writeJSON(w, out)
}

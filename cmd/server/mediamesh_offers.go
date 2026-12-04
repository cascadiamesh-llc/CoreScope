package main

// Adopt a gap (docs/mediamesh-grow.md): people offering to host a repeater
// in one of Grow the mesh's gaps, and the team's notes on how each is going.
// Kept in the fork's own database (mediamesh-coverage.db, as the receipts
// are), never the analyzer's.
//
//   GET    /api/mediamesh/offers            every offer and note, public
//   POST   /api/mediamesh/offers            {gap, handle, lat, lon, has}: an
//                                           offer; the answer's token takes it back
//   DELETE /api/mediamesh/offers?id=&token= takes an offer back
//   PATCH  /api/mediamesh/offers            (the team) {id, status} or
//                                           {gap, status: "asked"|"open"}
//
// Only a handle and a place snapped to a cell about a kilometre across are
// kept: never an address, never contact details.

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// HostOffer is one row: an offer to host (Handle set) or a team note on a
// gap (Kind "asked": the owner of the repeater there has been asked).
type HostOffer struct {
	ID     int64    `json:"id"`
	Gap    string   `json:"gap"`
	Kind   string   `json:"kind"` // "offer" or "asked"
	Handle string   `json:"handle,omitempty"`
	Lat    float64  `json:"lat,omitempty"`
	Lon    float64  `json:"lon,omitempty"`
	Has    []string `json:"has,omitempty"`
	Status string   `json:"status"`
	At     string   `json:"at"`
	Upd    string   `json:"updated"`
}

var offerHas = map[string]bool{"roof": true, "window": true, "tree": true, "power": true, "radio": true}
var offerStatus = map[string]bool{"offered": true, "talking": true, "building": true, "up": true, "hidden": true}

const (
	offerCellLat   = 0.01 // about 1.1 km
	offerMaxPerGap = 20
	offerMaxBody   = 2048
)

var offersMu sync.Mutex
var offerLimiter = newRateLimiter(20, time.Hour)

func ensureMMOffers(db *sql.DB) error {
	_, err := db.Exec(`CREATE TABLE IF NOT EXISTS mm_host_offers (
		id INTEGER PRIMARY KEY AUTOINCREMENT, gap TEXT NOT NULL, kind TEXT NOT NULL,
		handle TEXT NOT NULL DEFAULT '', lat REAL, lon REAL, has TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL, token TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, updated TEXT NOT NULL);
	CREATE INDEX IF NOT EXISTS mm_host_offers_gap ON mm_host_offers (gap)`)
	return err
}

// offerCell: a place to the middle of its cell, about 1.1 km each way.
func offerCell(lat, lon float64) (float64, float64) {
	round := func(v, step float64) float64 { return math.Round((math.Floor(v/step)+0.5)*step*1e5) / 1e5 }
	cLat := round(lat, offerCellLat)
	// one width for the whole row: from the cell's middle, not the point
	dLon := offerCellLat / math.Max(0.2, math.Cos(cLat*math.Pi/180))
	return cLat, round(lon, dLon)
}

// cleanHandle: a name to show, or "" when it won't do.
func cleanHandle(h string) string {
	h = strings.TrimSpace(h)
	if h == "" || utf8.RuneCountInString(h) > 40 {
		return ""
	}
	for _, r := range h {
		if unicode.IsControl(r) || r == '<' || r == '>' {
			return ""
		}
	}
	return h
}

func validGap(g string) bool {
	if g == "" || len(g) > 120 {
		return false
	}
	return strings.HasPrefix(g, "rep:") || strings.HasPrefix(g, "spot:")
}

func tokenHash(t string) string { sum := sha256.Sum256([]byte(t)); return hex.EncodeToString(sum[:]) }

func listOffers(db *sql.DB) ([]HostOffer, error) {
	if err := ensureMMOffers(db); err != nil {
		return nil, err
	}
	rows, err := db.Query(`SELECT id, gap, kind, handle, lat, lon, has, status, at, updated FROM mm_host_offers WHERE status != 'hidden' ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []HostOffer{}
	for rows.Next() {
		var o HostOffer
		var lat, lon sql.NullFloat64
		var has string
		if err := rows.Scan(&o.ID, &o.Gap, &o.Kind, &o.Handle, &lat, &lon, &has, &o.Status, &o.At, &o.Upd); err != nil {
			return nil, err
		}
		o.Lat, o.Lon = lat.Float64, lon.Float64
		if has != "" {
			o.Has = strings.Split(has, ",")
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// addOffer keeps an offer and gives back the token that takes it back.
func addOffer(db *sql.DB, gap, handle string, lat, lon float64, has []string, now time.Time) (int64, string, error) {
	if err := ensureMMOffers(db); err != nil {
		return 0, "", err
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM mm_host_offers WHERE gap = ? AND kind = 'offer' AND status != 'hidden'`, gap).Scan(&n); err != nil {
		return 0, "", err
	}
	if n >= offerMaxPerGap {
		return 0, "", fmt.Errorf("this gap has all the offers it can take: ask on the #mediamesh channel")
	}
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return 0, "", err
	}
	tok := hex.EncodeToString(b)
	slat, slon := offerCell(lat, lon)
	at := now.UTC().Format(time.RFC3339)
	res, err := db.Exec(`INSERT INTO mm_host_offers (gap, kind, handle, lat, lon, has, status, token, at, updated) VALUES (?, 'offer', ?, ?, ?, ?, 'offered', ?, ?, ?)`,
		gap, handle, slat, slon, strings.Join(has, ","), tokenHash(tok), at, at)
	if err != nil {
		return 0, "", err
	}
	id, _ := res.LastInsertId()
	return id, tok, nil
}

func (s *Server) handleOffersGet(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	offersMu.Lock()
	list, err := listOffers(st.db)
	offersMu.Unlock()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, map[string]interface{}{"offers": list})
}

func (s *Server) handleOffersPost(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, offerMaxBody))
	if err != nil {
		writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
		return
	}
	var b struct {
		Gap    string   `json:"gap"`
		Handle string   `json:"handle"`
		Lat    float64  `json:"lat"`
		Lon    float64  `json:"lon"`
		Has    []string `json:"has"`
	}
	if err := json.Unmarshal(body, &b); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	h := cleanHandle(b.Handle)
	switch {
	case !validGap(b.Gap):
		writeError(w, http.StatusBadRequest, "gap: which gap please")
		return
	case h == "":
		writeError(w, http.StatusBadRequest, "a name to show please, up to 40 characters")
		return
	case b.Lat < -90 || b.Lat > 90 || b.Lon < -180 || b.Lon > 180 || (b.Lat == 0 && b.Lon == 0):
		writeError(w, http.StatusBadRequest, "roughly where, please")
		return
	}
	has := []string{}
	for _, x := range b.Has {
		if offerHas[x] && len(has) < len(offerHas) {
			has = append(has, x)
		}
	}
	if ok, wait := offerLimiter.take("offers"); !ok {
		w.Header().Set("Retry-After", fmt.Sprint(int(wait.Seconds())+1))
		writeError(w, http.StatusTooManyRequests, "a lot of offers just now: try again in a while")
		return
	}
	offersMu.Lock()
	id, tok, err := addOffer(st.db, b.Gap, h, b.Lat, b.Lon, has, time.Now())
	offersMu.Unlock()
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, map[string]interface{}{"id": id, "token": tok})
}

func (s *Server) handleOffersDelete(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	id, _ := strconv.ParseInt(r.URL.Query().Get("id"), 10, 64)
	tok := r.URL.Query().Get("token")
	if id <= 0 || len(tok) != 32 {
		writeError(w, http.StatusBadRequest, "id and token please")
		return
	}
	offersMu.Lock()
	defer offersMu.Unlock()
	if err := ensureMMOffers(st.db); err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	res, err := st.db.Exec(`DELETE FROM mm_host_offers WHERE id = ? AND token = ? AND kind = 'offer'`, id, tokenHash(tok))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		writeError(w, http.StatusNotFound, "no such offer, or not yours to take back")
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// handleOffersPatch: the team marks an offer's progress, or notes a gap's
// owner as asked (or not).
func (s *Server) handleOffersPatch(w http.ResponseWriter, r *http.Request) {
	st, err := s.coveragePoints()
	if st == nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	var b struct {
		ID     int64  `json:"id"`
		Gap    string `json:"gap"`
		Status string `json:"status"`
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, offerMaxBody))
	if err != nil || json.Unmarshal(body, &b) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	now := time.Now().UTC().Format(time.RFC3339)
	offersMu.Lock()
	defer offersMu.Unlock()
	if err := ensureMMOffers(st.db); err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	switch {
	case b.ID > 0 && offerStatus[b.Status]:
		_, err = st.db.Exec(`UPDATE mm_host_offers SET status = ?, updated = ? WHERE id = ?`, b.Status, now, b.ID)
	case validGap(b.Gap) && b.Status == "asked":
		_, err = st.db.Exec(`DELETE FROM mm_host_offers WHERE gap = ? AND kind = 'asked'`, b.Gap)
		if err == nil {
			_, err = st.db.Exec(`INSERT INTO mm_host_offers (gap, kind, status, at, updated) VALUES (?, 'asked', 'asked', ?, ?)`, b.Gap, now, now)
		}
	case validGap(b.Gap) && b.Status == "open":
		_, err = st.db.Exec(`DELETE FROM mm_host_offers WHERE gap = ? AND kind = 'asked'`, b.Gap)
	default:
		writeError(w, http.StatusBadRequest, "status: offered, talking, building, up or hidden for an offer; asked or open for a gap")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

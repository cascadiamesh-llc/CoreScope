package main

import (
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// "A day in 60 seconds": the photo, video and voice packets of the last
// hours, for the Live page's night-sky view to replay sped up. Each event
// carries what the Live page needs to draw it: the path an observer heard it
// by (hop prefixes, resolved in the browser as for live packets), and the
// few payload bytes that say which clip it belongs to. Clip announcements
// (VI1/VV1/VE3/VM1 text) the analyzer could read come alongside, so the
// replay can name photos, videos and voice the way the live feed does.

// MediaMeshReplayEvent is one photo, video or voice packet.
type MediaMeshReplayEvent struct {
	Hash     string   `json:"hash"`
	TS       string   `json:"ts"`
	Type     string   `json:"type"` // GRP_DATA | RAW_CUSTOM
	Path     []string `json:"path"`
	Observer string   `json:"observer,omitempty"`
	// The payload fields that identify the clip, trimmed.
	Raw           string `json:"raw,omitempty"`
	ChannelHash   *int   `json:"channelHash,omitempty"`
	DataType      *int   `json:"dataType,omitempty"`
	DecryptedBlob string `json:"decryptedBlob,omitempty"`
	// Kept: a piece of a clip from before the analyzer's memory, rebuilt from
	// the kept clip (mm_clips): which clip and piece it was, said outright.
	Kept    bool   `json:"kept,omitempty"`
	SID     string `json:"sid,omitempty"`
	Kind    string `json:"kind,omitempty"`
	Index   *int   `json:"index,omitempty"`
	Total   int    `json:"total,omitempty"`
	Seconds int    `json:"seconds,omitempty"`
	// a parity or Fast MediaMesh repair piece of a kept clip
	Parity bool `json:"parity,omitempty"`
	Repair bool `json:"repair,omitempty"`
}

// MediaMeshAnnouncement is a readable clip announcement.
type MediaMeshAnnouncement struct {
	TS   string `json:"ts"`
	Text string `json:"text"`
}

// MediaMeshReplay is /api/analytics/mediamesh/replay.
type MediaMeshReplay struct {
	From          string                  `json:"from"`
	To            string                  `json:"to"`
	Events        []MediaMeshReplayEvent  `json:"events"`
	Announcements []MediaMeshAnnouncement `json:"announcements"`
	Truncated     bool                    `json:"truncated,omitempty"`
	// MemoryFrom: the oldest packet the analyzer still holds; before it the
	// replay is rebuilt from the kept clips: each packet along the route it
	// was heard by, from the clip's kept flight recorder (mm_cliplogs), or,
	// for a clip without one, one event per piece heard along its furthest path.
	MemoryFrom string `json:"memoryFrom,omitempty"`
	Kept       int    `json:"kept,omitempty"`
}

const mediaMeshReplayMax = 6000

var mediaMeshAnnouncementRe = regexp.MustCompile(`(?i)(^|[\s:])(VI1|VV1|VE3|VM1):[0-9a-z]+:[0-9a-z]+:[0-9a-z]+:[0-9a-z]+`)

func (s *Server) handleMediaMeshReplay(w http.ResponseWriter, r *http.Request) {
	hours := 24
	if v, err := strconv.Atoi(r.URL.Query().Get("hours")); err == nil && v >= 1 && v <= 72 {
		hours = v
	}
	if s.store == nil {
		now := time.Now().UTC().Format(time.RFC3339)
		writeJSON(w, &MediaMeshReplay{To: now, From: now, Events: []MediaMeshReplayEvent{}, Announcements: []MediaMeshAnnouncement{}})
		return
	}
	writeJSON(w, s.store.cachedMediaMesh("mediamesh-replay|"+strconv.Itoa(hours), func() interface{} {
		now := time.Now().UTC()
		out := &MediaMeshReplay{To: now.Format(time.RFC3339), Events: []MediaMeshReplayEvent{}, Announcements: []MediaMeshAnnouncement{}}
		since := now.Add(-time.Duration(hours) * time.Hour).Format(time.RFC3339)
		s.store.mediaMeshReplay(since, out)
		// The analyzer holds only so many hours of packets; before that, the
		// kept clips stand in.
		mem := s.store.oldestFirstSeen()
		out.MemoryFrom = mem
		if mem > since {
			if st, _ := s.coveragePoints(); st != nil {
				if kept, err := keptMMClips(st.db, now.Add(-time.Duration(hours)*time.Hour-2*time.Hour).Format(time.RFC3339)); err == nil {
					logOf := func(sid string) *MediaMeshClipLog { return keptClipLog(st.db, strings.ToLower(sid)) }
					ev := keptReplayEvents(kept.Clips, since, mem, logOf)
					out.Kept = len(ev)
					out.Events = append(ev, out.Events...)
					sort.SliceStable(out.Events, func(i, j int) bool { return out.Events[i].TS < out.Events[j].TS })
					if len(out.Events) > mediaMeshReplayMax {
						out.Events = out.Events[len(out.Events)-mediaMeshReplayMax:]
						out.Truncated = true
					}
				}
			}
		}
		// the whole window asked for, so the replay's clock runs over it all
		out.From = since
		return out
	}))
}

// oldestFirstSeen: when the oldest packet the analyzer still holds was
// first seen ("" when it holds none).
func (s *PacketStore) oldestFirstSeen() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	oldest := ""
	for _, tx := range s.packets {
		if tx != nil && tx.FirstSeen != "" && (oldest == "" || tx.FirstSeen < oldest) {
			oldest = tx.FirstSeen
		}
	}
	return oldest
}

// keptReplayEvents: the pieces of the kept clips that crossed the mesh
// between since and before (clips wholly before the analyzer's memory, so
// none is told twice). A clip whose flight recorder is kept (logOf, may be
// nil) replays as memory would: one event per packet, data, parity and
// repair pieces alike, when it was first heard and along the longest path
// any observer heard it by. Without one, one event per piece the far end
// heard (every piece when it isn't known which), spread from the clip's
// first piece to its last, along the furthest path it was heard by.
func keptReplayEvents(clips []MediaMeshClip, since, before string, logOf func(sid string) *MediaMeshClipLog) []MediaMeshReplayEvent {
	var out []MediaMeshReplayEvent
	for _, c := range clips {
		if len(c.Path) == 0 || c.SID == "" {
			continue // it never crossed a repeater
		}
		first, last := c.FirstAt, c.LastAt
		if first == "" {
			first = c.At
		}
		if last == "" || last < first {
			last = first
		}
		if first < since || (before != "" && last >= before) {
			continue
		}
		if logOf != nil {
			if ev := clipLogReplayEvents(c, logOf(c.SID)); len(ev) > 0 {
				out = append(out, ev...)
				continue
			}
		}
		idx := c.HeardIdx
		if len(idx) == 0 {
			n := c.Total
			if n <= 0 || n > 64 {
				n = 1
			}
			for i := 0; i < n; i++ {
				idx = append(idx, i)
			}
		}
		t0, t1 := parseTimestamp(first), parseTimestamp(last)
		span := t1.Sub(t0)
		for k, i := range idx {
			at := t0
			if len(idx) > 1 && span > 0 {
				at = t0.Add(time.Duration(float64(span) * float64(k) / float64(len(idx)-1)))
			}
			piece := i
			kind := c.Kind
			out = append(out, MediaMeshReplayEvent{
				Hash: c.SID + ":" + strconv.Itoa(i), TS: at.UTC().Format(time.RFC3339), Type: "GRP_DATA",
				Path: append([]string{}, c.Path...), Observer: c.Observer,
				Kept: true, SID: c.SID, Kind: kind, Index: &piece, Total: c.Total, Seconds: c.Seconds,
			})
		}
	}
	return out
}

// clipLogReplayEvents: one event per packet of the clip's flight recorder,
// as mediaMeshReplay gives a packet in memory: first heard, along the longest
// path an observer heard it by (the earlier hearing on a tie). Packets no
// observer heard past a repeater are left out, as in memory.
func clipLogReplayEvents(c MediaMeshClip, l *MediaMeshClipLog) []MediaMeshReplayEvent {
	if l == nil {
		return nil
	}
	var out []MediaMeshReplayEvent
	for n, p := range l.Pieces {
		var best *MediaMeshClipHeard
		firstAt := ""
		for i := range p.Heard {
			h := &p.Heard[i]
			if h.At != "" && (firstAt == "" || h.At < firstAt) {
				firstAt = h.At
			}
			if best == nil || len(h.Path) > len(best.Path) || (len(h.Path) == len(best.Path) && h.At < best.At) {
				best = h
			}
		}
		if best == nil || len(best.Path) == 0 || firstAt == "" {
			continue
		}
		hash := p.Hash
		if hash == "" {
			hash = c.SID + ":" + strconv.Itoa(n)
		}
		piece := p.Index
		out = append(out, MediaMeshReplayEvent{
			Hash: hash, TS: firstAt, Type: "GRP_DATA",
			Path: append([]string{}, best.Path...), Observer: best.Observer,
			Kept: true, SID: c.SID, Kind: c.Kind, Index: &piece, Total: c.Total, Seconds: c.Seconds,
			Parity: p.Parity, Repair: p.Repair,
		})
	}
	return out
}

// trimHex keeps the first n hex characters of a payload field.
func trimHex(v interface{}, n int) string {
	s, _ := v.(string)
	if len(s) > n {
		s = s[:n]
	}
	return strings.ToLower(s)
}

func intField(v interface{}) *int {
	if f, ok := v.(float64); ok {
		i := int(f)
		return &i
	}
	return nil
}

// mediaMeshReplay fills out with the packets first seen since `since` (RFC
// 3339), oldest first.
func (s *PacketStore) mediaMeshReplay(since string, out *MediaMeshReplay) {
	s.mu.RLock()
	mediaMeshMu.RLock()
	bursts := s.mediaMeshBurstsLocked(since)
	for _, tx := range s.packets {
		if tx == nil || tx.FirstSeen < since || tx.PayloadType == nil {
			continue
		}
		pt := *tx.PayloadType
		if pt == PayloadGRP_TXT {
			d := tx.ParsedDecoded()
			if text, _ := d["text"].(string); text != "" && mediaMeshAnnouncementRe.MatchString(text) {
				out.Announcements = append(out.Announcements, MediaMeshAnnouncement{TS: tx.FirstSeen, Text: text})
			}
			continue
		}
		if !mediaMeshIsMedia(tx, bursts) {
			continue // not media: a lone packet on a channel the analyzer can't read, or other data
		}
		// the longest path any observer heard it by on radio2
		var best *StoreObs
		bestN := -1
		for _, o := range tx.Observations {
			if _, ok := mediaMeshObs[o.ID]; !ok {
				continue
			}
			if n := len(parsePathJSON(o.PathJSON)); n > bestN {
				best, bestN = o, n
			}
		}
		if best == nil {
			continue
		}
		name := "GRP_DATA"
		if pt == mediaPayloadRawCustom {
			name = "RAW_CUSTOM"
		}
		ev := MediaMeshReplayEvent{Hash: tx.Hash, TS: tx.FirstSeen, Type: name, Path: parsePathJSON(best.PathJSON), Observer: best.ObserverName}
		if ev.Path == nil {
			ev.Path = []string{}
		}
		d := tx.ParsedDecoded()
		ev.Raw = trimHex(d["raw"], 12)
		ev.ChannelHash = intField(d["channelHash"])
		ev.DataType = intField(d["dataType"])
		ev.DecryptedBlob = trimHex(d["decryptedBlob"], 12)
		out.Events = append(out.Events, ev)
	}
	mediaMeshMu.RUnlock()
	s.mu.RUnlock()
	sort.Slice(out.Events, func(i, j int) bool { return out.Events[i].TS < out.Events[j].TS })
	sort.Slice(out.Announcements, func(i, j int) bool { return out.Announcements[i].TS < out.Announcements[j].TS })
	if len(out.Events) > mediaMeshReplayMax {
		out.Events = out.Events[len(out.Events)-mediaMeshReplayMax:]
		out.Truncated = true
	}
	if len(out.Events) > 0 {
		out.From = out.Events[0].TS
	}
}

# Repeaters gone quiet

The last card on the MediaMesh overview, below **Help observe MediaMesh** and [Newest repeaters](mediamesh-newest.md). It lists the
MediaMesh repeaters the overview counted before but stopped counting in the last week, most recent first, so a drop
in the repeater count can be traced to the nodes behind it.

## Why a repeater stops counting

A repeater counts while its newest MediaMesh sign is under 7 days old. When that sign is only
that it was seen relaying MediaMesh packets (weaker evidence), it counts for 2 days. It also
stops counting when it reports radio2 off.

The ingestor prunes old signs (relayed ones after 2 days, the rest after 30), so the server
notes every repeater it knows every few minutes, with the first and last time it was known to
run MediaMesh and how (`mm_repeaters_seen`, beside the kept clips). The card is what's noted, not
counted now, and stopped counting in the last 7 days: when it reported radio2 off, or when its
last sign aged out (2 days after it for a relayed one, 7 for the rest). The list starts from what the analyzer still knew when
this card arrived (v3.19.0-mediamesh.26): relayed-only repeaters that aged out more than 2 days
before that are gone.

## On the card

- **Dropped out in the last week**: how many stopped counting in the last 7 days, beside the
  number counted now.
- **Still on the air**: the analyzer heard the node on some radio in the last 2 days, after its
  last MediaMesh sign. It's running, but radio2 is quiet: turned off, changed setting, or it
  simply hasn't relayed any MediaMesh lately.
- **Silent everywhere**: nothing heard from the node since: down, out of power, or out of range.
- **Turned radio2 off**: it reported it.
- A table: the node, where it is, when it was last on MediaMesh, how that was known, and what
  became of it.

`GET /api/analytics/mediamesh/quiet`. Server: `cmd/server/mediamesh_quiet.go` (tests in
`mediamesh_quiet_test.go`); page: `public/mediamesh-quiet.js` (tests in
`tests/unit/test-mediamesh-quiet.js`).

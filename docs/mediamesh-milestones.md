# Milestones

A card on the MediaMesh overview, after **Recap: this week on MediaMesh**: records as MediaMesh
sets them, each with a short post for #mediamesh. The newest of the last week also goes in the
banner at the top of the overview, with the repeater counts and km² covered it already showed.

## What counts

Found every 5 minutes, with the clip keeping, in what the observers heard:

- **Longest hop**: the longest hop between two MediaMesh repeaters on radio2, where the path
  names both for sure and both sent their own positions (not placed by their names). A new
  record needs to be half a kilometre past the last.
- **Most hops**: a clip heard whole (every piece, or rebuilt with parity) over more hops than
  any before.
- **Busiest day**: more clips announced in a day (Pacific time) than any day before, once the
  day is over.
- **New place**: the first clip heard whole by an observer in a neighbourhood (the first part
  of its nearest place).
- **Repeaters**: the MediaMesh repeater counts reached (5, 10, 15, 20, 25, 30, 40, 50, …),
  dated by when each repeater was first seen. Worked out in the browser.

A record no observer hears doesn't count. The first time each kind is worked out, what's
already there (the kept week of clips, the time machine's backbone links, the kept clip hours)
is taken as the starting point and not celebrated, so the first milestones are real ones.

## On the card

- The newest four, as cards. Pick one to see its post.
- **The post for #mediamesh**: one short message (at most 130 characters), with **Copy the
  post**. The team (signed in as admin) can mark one as posted.
- **Close to a record**: this week's longest hop and today's clips so far, against the
  records they haven't beaten.
- **Earlier**: the next six.

Kept in `mm_milestones` in the fork's own database (`mediamesh-coverage.db`).
`GET /api/analytics/mediamesh/milestones` gives `milestones` (newest first: `id`, `kind`,
`value`, `at`, `detail`, `posted`), `records` and `near`; `PATCH` (admins) with `{id, posted}`
marks one posted. Server: `cmd/server/mediamesh_milestones.go` (tests in
`mediamesh_milestones_test.go`); page: `public/mediamesh-milestones.js` (tests in
`tests/unit/test-mediamesh-milestones.js`).

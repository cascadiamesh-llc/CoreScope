# Who's out there

A card on the MediaMesh overview, after **When MediaMesh is busy** and before Milestones: how many people use MediaMesh
each week, and how many of them are new. **12 weeks** or **6 months**.

## Who counts

- **Senders**: whoever announced a photo, video or voice clip (`VI1`/`VV1`/`VE3`/`VM1`) on a
  channel the analyzer reads, by the name on the channel message. Clips sent only in direct
  messages or on private channels can't be counted. Senders are counted from the week this
  card was first deployed; nothing earlier is kept.
- **Helpers**: radios that sent delivery receipts or coverage points, by the key they signed
  them with. These go back 26 weeks the first time it runs, as far as the receipts and points
  are kept.

Each counts once a week (Monday to Sunday, UTC), however much it sends. **New** means never seen
before as that kind.

## What's kept

Never a name or a key. Each is kept as a salted SHA-256 hash (the salt is random, made once and
kept in the same database) beside the weeks it was seen, in `mm_people` in the fork's own
database (`mediamesh-coverage.db`). That's enough to count each week and to tell who's new or
came back, and nothing else. The tally runs with the clip keeping, every 5 minutes, over the
last day of announcements and the last 8 days of receipts and points.

## On the card

- This week so far: people who sent a clip, how many of them are new, radios helping, and how
  many have sent a clip since counting began.
- A bar per week, split into new and back again, with a line for radios helping. This week's
  bar is paler, since the week isn't over.
- **What changed**: the best week yet for new senders, last week against four weeks before,
  and of the senders new in the 8 weeks before this one, how many sent again the week after
  (once 3 or more can be told).

`GET /api/analytics/mediamesh/people`: `weeks` (`week`, `senders`, `newSenders`, `helpers`,
`newHelpers`), `sendersFrom`, `helpersFrom`, `everSenders`, `everHelpers`, `cameBack`
(`of`, `n`). Server: `cmd/server/mediamesh_people.go` (tests in `mediamesh_people_test.go`);
page: `public/mediamesh-people.js` (tests in `tests/unit/test-mediamesh-people.js`).

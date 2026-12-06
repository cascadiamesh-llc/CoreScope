# Where MediaMesh is unwatched

A card at the bottom of the MediaMesh overview, just above **Help observe MediaMesh**. It
shows where repeaters pass radio2 traffic on that no observer hears first-hand, and where one
more observer would see the most of it.

## How it's worked out

A repeater adds its hash to a flooded packet's path as it passes the packet on. So the last
hop in what an observer heard is the repeater it heard directly, and the hops before it were
seen only second-hand. Over the last 7 days of radio2, for each MediaMesh repeater:

- **relayed**: the transmissions with it anywhere in an observer's path;
- **watched**: those where it was the last hop of at least one observer's path;
- **observers**: how many observers heard it first-hand.

Around a repeater nobody hears directly, coverage, timing and lost pieces are guesses made from
what happens further along. Hops by a one-byte hash, or by a hash several MediaMesh repeaters
share, aren't counted; the card says how many relays that leaves out.

## On the card

- The share of the week's relays an observer heard first-hand, and how many repeaters (with 5
  relays or more) no observer heard directly.
- A map of the repeaters, coloured by how well they're watched (nobody first-hand, under 1 in
  5, under 3 in 5, well) and sized by how much they relay. A dashed circle marks the best spot
  for a new observer.
- **Where an observer would help most**: beside the repeater with the most unseen relays within
  about 8 km of it, counting its neighbours', with the repeaters it would hear and a link to
  **Add your observer**. 8 km is a rough figure for an observer up high; hills and buildings
  aren't in it.
- **Least watched**: the repeaters with the most unseen relays.

`GET /api/analytics/mediamesh/watch`. Server: `cmd/server/mediamesh_watch.go` (tests in
`mediamesh_watch_test.go`); page: `public/mediamesh-watch.js` (tests in
`tests/unit/test-mediamesh-watch.js`).

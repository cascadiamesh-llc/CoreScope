# Grow the mesh (`#/mediamesh-grow`)

The five moves that would do the most, one after another: each is counted
against the mesh as it would be with the moves before it, so the list never
suggests covering the same streets twice, and no two moves are within 3 km.

**Candidates**

- Main-mesh repeaters already up that could turn radio2 on: heard in the
  last 3 days, not on MediaMesh, near the mesh (within 8 km of its edge),
  at least 1 km from a MediaMesh repeater; the 30 busiest. "Ask the owner"
  opens the node's page.
- High ground with no repeater yet (`candidateSpots`, as Best spots on the
  coverage card), named by the nearest place. "Try it in MediaMeshLab"
  opens the lab with a repeater there.

Each is worked out with a 10 m mast and the quick estimate (200 m cells,
20 km out) and its links repeater to repeater over the terrain.

**Goals**

- People reached (2020 Census block groups) not reached today.
- Covered twice: ground reached by one repeater today that it would reach
  too, so it stays covered if one goes down.
- Water: water nothing reaches today (ferries, water taxis).
- No single point of failure: moves that link repeaters on both sides of a
  repeater whose loss alone would split the mesh, then people.

The tiles add up all five: people, land and water, and the single points of
failure left. Logic and tests: `public/mediamesh-grow.js`,
`tests/unit/test-mediamesh-grow.js`.

## Adopt a gap

Each move shows where it stands: **N offers to host**, **Owner asked**, **Talking**, **Being
built**, **Up**, or **Nobody yet**. The buttons above the list show only the moves in one state.

- **Offer to host** (on a spot with no repeater yet): a name to show (mesh or Discord, up to
  40 characters) and what you've got (a roof, a balcony or high window, a tall tree, power
  there, a radio already). Only the name and the cell the offer is in (about a kilometre
  across, snapped on the server) are kept and shown, never an address or contact details. The
  team reaches people on the #mediamesh channel or Discord. The browser keeps a token that takes
  the offer back (**Take back my offer**). An offer on a spot within 3 km counts for it, since
  spots move a little as the mesh grows.
- Offers show on the map as a hexagon over their cell, and a tile counts them.
- **The team** (admins) marks each offer's progress (talking, being built, up, or hidden), and
  for a repeater already up, notes when its owner has been asked to turn radio2 on.

`/api/mediamesh/offers`: GET lists them (public); POST `{gap, handle, lat, lon, has}` adds one
(20 an hour across everyone, 20 a gap) and answers `{id, token}`; DELETE `?id=&token=` takes
one back; PATCH (admins) `{id, status}` or `{gap, status: "asked"|"open"}`. Kept in the fork's
own database (`mm_host_offers`), with the token only hashed. Logic and tests:
`public/mediamesh-adopt.js`, `cmd/server/mediamesh_offers.go`,
`tests/unit/test-mediamesh-solar-adopt.js`, `cmd/server/mediamesh_power_test.go`.

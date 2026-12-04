# Antenna X-ray, Horizon view and the growth video

**Antenna X-ray**, with two views of one repeater (**Pattern** and
**Horizon**), is on the MediaMeshLab page, under the wind tunnel, where its
pattern can be used as that repeater's antenna. **Make a video** is on the
MediaMesh tab, beside the coverage map's **Play growth**.

## Antenna X-ray (Pattern)

How a repeater's antenna really hears in each direction, from links the
analyzer already hears.

**The links.** `GET /api/analytics/mediamesh/xray?pk=<public key>`
(`cmd/server/mediamesh_xray.go`) lists the repeater's neighbours from the
neighbour graph that have a position and three or more SNR readings, 0.1 to
60 km away. An edge carries an SNR when one end is an observer, so each is
either what the repeater heard (it's an observer: `heard_by: "it"`) or how an
observer heard it (`"them"`). The path loss is the same either way. Main mesh
and radio2 links both count: the two share the antenna. Neighbours placed by
their name, and hidden or blacklisted nodes, are left out.

**Expected.** For each link the coverage model's `pathProfile` (repeater view:
free space, the terrain between them with the earth's curve, the ground's
reflection, both antenna heights, owners' known heights included) gives the
path loss. SNR plus path loss would be the same for every link but for the
antennas, powers and noise, so its median is the mesh's usual level, taken
from links clear of both ends of the SNR window: a radio reports nothing under
its floor and strong signals stop climbing near the top. Expected SNR is that
level minus the link's loss, held to the window the links show. What's left,
heard minus expected, is the antenna and what's around it, plus the
neighbour's own antenna and power.

**The pattern.** The median of what's left in each 30° sector (centred on
north, every 30°), judged once a sector has 3 or more neighbours: one
neighbour's antenna or power shouldn't decide it. Sectors with 1 or 2 are
drawn dotted, as a hint; with none, hatched. The polar plot has rings every
5 dB, the dashed circle is as expected, and the dots are the neighbours
(bigger: more packets).

**What it says.** Next to each other, sectors that say the same thing
(within 2 dB of expected, 2 dB or more stronger, 2 dB or more weaker, or too
few to tell) run together into one finding, with the neighbours that make it.
A stronger direction mostly made of neighbours over 150 m above the repeater
says so: their masts, which the model takes as 10 m unless the owner gave a
height, may be why. Then one line against the omni (or the antenna set in
MediaMeshLab) the coverage map assumes, and the links furthest from
expected.

**Using it in the Lab.** **Use this pattern in the Lab** gives the repeater a
**Measured** antenna in MediaMeshLab (`antenna: "measured"` and its 12
sector values in its tune): the model's omni, then each direction up or down
by what's heard that way, straight between sector centres, held to ±12 dB;
sectors with too few neighbours stay as the omni. Its coverage, its links to
added repeaters and the tiles are worked out again with it, and its panel
opens. Once a repeater has been X-rayed, **Measured** is also among the
antenna types in its panel, beside Omni, Yagi and the rest.

## Horizon view

The skyline from the antenna, all the way round: for every degree, the
highest angle of the terrain out to 60 km, from the antenna's height above
sea level, with the earth's curve and refraction taken in (k = 4/3). Heights
are stretched so it shows. The neighbours are where their antennas would be:
filled above the terrain (in sight), rings behind it, with how far out the
terrain in the way is. Under the skyline a band shows what the X-ray found in
each direction, so a weak direction can be read against what's in the way.

The terrain is the coverage map's: Mapzen elevation tiles (SRTM, USGS), about
30 m per pixel near the repeater and 150 m further out. Trees and buildings
aren't in it. Both views load their own tiles, around the repeater and its
neighbours.

## Mesh growth video

**Make a video**, beside **Play growth** on the coverage map, records the
growth as a video to post. Each MediaMesh repeater joins on the day it was
first seen (`first_seen`; unknown: from the start), and the coverage it adds
lights up, glowing for its first four days; the date, the repeaters and the
area (land only, in the view shown: people on the ground, or repeater to
repeater) count up beside the map. A ring goes out from each repeater as it
joins, the same for all of them.

- **Sizes:** Instagram post (1080 × 1350), Reels, Shorts and TikTok
  (1080 × 1920), YouTube (1920 × 1080).
- **Colours:** CascadiaMesh's (navy, blue, green, with gold only to pick
  things out) or MediaMesh pink, as on the analyzer.
- **Length:** 1.5 s at the start, the growth over about a third of a second a
  day (10 to 24 s), and 3.5 s on today, easing in and out.
- **Drawing:** its own canvas: the terrain shaded from the northwest from the
  same elevation tiles, then the coverage, then the repeaters and the words,
  30 frames a second (`mediamesh-timelapse.js`).
- **Recording:** in the browser, with MediaRecorder, as it plays: MP4 where
  the browser records it (Chrome, Edge, Safari), WebM otherwise (Firefox),
  which Instagram won't take. The tab has to stay in front while it records.

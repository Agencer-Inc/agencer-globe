# 317-3902 REPORT: the globe's base map, seen at zoom 2, 6 and 8 under three network states

**With CARTO out of reach, zoom 6 and 8 show one flat land colour: no coast, no sea, no
borders, no names.** Seen in a real browser on this room's served globe, not predicted from
code. Zoom 2 draws the pack's map in all three states. With CARTO reachable, zoom 6 and 8 draw
CARTO's streets as intended.

Taken on 632a229 (master, pull request 9's squash), before any code change.

## How the pictures were taken

- The globe: `npx next build`, then `next start -H 127.0.0.1 -p 7431`, page
  `http://127.0.0.1:7431/?control=1`. `NEXT_PUBLIC_TILE_PROXY` unset, so the browser asks CARTO
  itself.
- The browser: gStack's browse daemon (headless Chromium), viewport 1280x720, started with
  gStack's own GPU opt-out (`GSTACK_DISABLE_GPU=off`) read from a file. No GPU switch on any
  start line. WebGL2 came up on SwiftShader: `WebGL 2.0 (OpenGL ES 3.0 Chromium) | ANGLE
  (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)`.
- The camera: the page's own MapLibre map, reached through React's fiber, `jumpTo` Split,
  Croatia (43.508 N, 16.440 E), pitch 0, bearing 0, globe projection. Each picture waits until
  every tile has landed or failed (the page animates without end, so `idle` never fires), then
  reads the camera and the map's layers back.
- Network off: Chromium behind a refusing proxy on 127.0.0.1:7432 that passes loopback and
  refuses every other host. CARTO blocked: the same proxy refusing `*.cartocdn.com` only and
  tunnelling the rest. Each proxy logged every host it refused or passed.
- Only the browser's network was cut. The globe's own server still reached its data feeds;
  none of them feeds the base map.

## The nine pictures

Blob id is `git hash-object` of the picture. Layers are those in zoom range and visible.
CARTO tiles are counted on the map's own `sourcedata` and `error` events.

| state | zoom | picture | blob id | layers in range | CARTO tiles | verdict |
|---|---|---|---|---|---|---|
| network on | 2 | on-z2.png | 3547bb5ba94d0623f038969fbc6330220d2f528b | bm-water, bm-land, bm-lakes, bm-borders, bm-country-label | none asked | RIGHT: the pack's land, sea, borders and country names on the globe |
| network on | 6 | on-z6.png | 3e18428109fe6d6a0b53cee2c4b86fa26bfb588f | background, water, boundary_country_inner, place_country_1 | 9 landed, 0 failed | RIGHT, one flaw: CARTO's coast, borders and towns; a strip along the bottom and right edges shows land colour where no CARTO tile drew, unchanged 5 s later |
| network on | 8 | on-z8.png | 8135a97db6c856ab8ab4065dbc69428901501170 | background, water, boundary_country_inner | 18 landed, 0 failed | RIGHT: CARTO's coast, islands, border and town names around Split |
| network off | 2 | off-z2.png | fbb305caeef326465b167c539f2e1b3ac516a1fd | bm-water, bm-land, bm-lakes, bm-borders, bm-country-label | none asked | RIGHT: the same pack map as network on |
| network off | 6 | off-z6.png | 7d15f4f37bb177b9c6ed33fa5460c6dd4de64b83 | background, water, boundary_country_inner, place_country_1 | 0 landed, 15 failed | BROKEN: one flat land colour, nothing else |
| network off | 8 | off-z8.png | 520f727c09b3423a28360fbae52dea3652b224a9 | background, water, boundary_country_inner | 0 landed, 30 failed | BROKEN: one flat land colour, nothing else |
| CARTO blocked | 2 | blocked-z2.png | ccc2d061eb1eb1479ce1964e169a2e391f6fbf6d | bm-water, bm-land, bm-lakes, bm-borders, bm-country-label | none asked | RIGHT: the same pack map as network on |
| CARTO blocked | 6 | blocked-z6.png | 7d15f4f37bb177b9c6ed33fa5460c6dd4de64b83 | background, water, boundary_country_inner, place_country_1 | 0 landed, 15 failed | BROKEN: one flat land colour, nothing else |
| CARTO blocked | 8 | blocked-z8.png | 520f727c09b3423a28360fbae52dea3652b224a9 | background, water, boundary_country_inner | 0 landed, 30 failed | BROKEN: one flat land colour, nothing else |

## What the pictures say

- **The blocked case is broken.** From zoom 6 the pack's ground has ended and CARTO has no tile
  to draw. The one CARTO layer that needs no tile is its `background`, CARTO's land colour, and
  it fills the whole view. The first failure: `AJAXError: Failed to fetch (0):
  https://tiles-b.basemaps.cartocdn.com/vectortiles/carto.streets/v1/6/34/23.mvt`.
- **No coast and no second colour at zoom 6 with CARTO blocked**, so the code's reading stands:
  the sky and the globe's rim add nothing at pitch 0 this close.
- **Network off and CARTO blocked are the same picture**, byte for byte, at zoom 6 and at zoom
  8 (same blob ids). The base map's only off-Mac asks are CARTO's tiles. The proxies' logs:
  network off refused CARTO's four tile hosts (30 refusals), `earthquake.usgs.gov` (2) and
  `fonts.googleapis.com` (1); CARTO blocked refused only CARTO's four tile hosts (30) and passed
  the other two.
- **Zoom 2 is fine everywhere.** CARTO is asked for nothing below zoom 6, as designed.

## After the mend: CARTO blocked, taken again on 8dc497a

The mend (8dc497a): the pack's water, land and lakes draw at every zoom and CARTO's land
starts hidden; on the first `sourcedata` event naming `carto` that carries a tile, the pack's
ground ends at zoom 6 and CARTO's land shows. Rebuilt and served on 127.0.0.1:7433, same
daemon, same proxy refusing `*.cartocdn.com` only, same camera.

| state | zoom | picture | blob id | layers in range | CARTO tiles | verdict |
|---|---|---|---|---|---|---|
| CARTO blocked | 2 | blocked-z2-mended.png | 80a2878e486ea4efba55f13e7768af50be095ec8 | bm-water, bm-land, bm-lakes, bm-borders, bm-country-label | none asked | RIGHT: unchanged, the pack's map |
| CARTO blocked | 6 | blocked-z6-mended.png | b5ed13745e82ebe537054408040eed6788aa1c16 | bm-water, bm-land, bm-lakes, water, boundary_country_inner, place_country_1 | 0 landed, 15 failed | MENDED: the pack's coast, sea and islands of the Adriatic; no borders or names (the pack's end at 6, not this leg) |
| CARTO blocked | 8 | blocked-z8-mended.png | 1f94c884bea0ec64f550d5798588a1e532b7bbb9 | bm-water, bm-land, bm-lakes, water, boundary_country_inner | 0 landed, 29 failed | MENDED: the pack's coast and islands around Split at 1:50m; no borders or names |
| network on | 6 | on-z6-mended.png | 3e18428109fe6d6a0b53cee2c4b86fa26bfb588f | background, water, boundary_country_inner, place_country_1 | 9 landed, 0 failed | UNCHANGED: byte for byte the same picture as on-z6.png, so the hand-off fired on MapLibre's real tile event |

- PIXELS RED: blocked-z6.png and blocked-z8.png. PIXELS GREEN: blocked-z6-mended.png and
  blocked-z8-mended.png.
- The network-on zoom 6 picture is a fourth, beyond the three the plan named: the test's map is
  a model, and only a real MapLibre can show that a landed CARTO tile still hands over.
- CARTO's `water` and border layers are in range at 6 and 8 with CARTO blocked, but they have no
  tile, so they draw nothing.

## sha256

`shasum -a 256` of each picture, taken at review on 6d4df5f. The pairs the tables call byte for
byte the same match here too.

| picture | sha256 |
|---|---|
| on-z2.png | f7956793a6b94d498db005b5dc1c7a973f8ee4bbcbe2f7b8d1f96171a03a227e |
| on-z6.png | dadf5d2e86ea0ef55c91146af5b79b16df25ba4b37e20f1e9b1ee7411bf8fd4f |
| on-z8.png | b07a4873ea8573bf218281d2663a56b48c00cb394f3bc75815d1e9ef381e3c68 |
| off-z2.png | 089eeeb8421a8a1a87fe656235fd3ff81e0e8001e50a531aca3af5be0dd42a9b |
| off-z6.png | 16948c0558d9557dabc88797437a04b09607822c66e82b052ab3aa07f201f768 |
| off-z8.png | a58d58fad491d0746a84a39e18aab3e62e2069233fa8f4b000db107c484fa075 |
| blocked-z2.png | 7daaebd1c1a3b9de99b5739f9921a32a8596ff9cc6303b1e57a1fb1d3b699d03 |
| blocked-z6.png | 16948c0558d9557dabc88797437a04b09607822c66e82b052ab3aa07f201f768 |
| blocked-z8.png | a58d58fad491d0746a84a39e18aab3e62e2069233fa8f4b000db107c484fa075 |
| blocked-z2-mended.png | bae41d3dbdd86c5788f313776499c80c1b9f83dddafd4e03e6e453213793ab98 |
| blocked-z6-mended.png | 94c6a4a4f3cb218e04f28636fd04fb4424ab22a8aead49640189314ef3567090 |
| blocked-z8-mended.png | 292d47cf9ce3d1d735aa89ea010792b725084cf7405896c7c78a0992fbf18647 |
| on-z6-mended.png | dadf5d2e86ea0ef55c91146af5b79b16df25ba4b37e20f1e9b1ee7411bf8fd4f |

## At ship: a CARTO 404 is not CARTO's first tile

The seat ruled at the landing park that the hand-off waits for a landed tile that carries data.
MapLibre loads a vector tile answered 404 as an empty tile (maplibre-gl-dev.mjs:2950-2952,
:5186-5190) and still fires `sourcedata` with it (:6098-6101), so the 8dc497a listener handed
over on a 404. A parsed tile always carries a feature index (maplibre-gl-worker-dev.mjs:113-117,
:250), copied to `tile.latestFeatureIndex` (maplibre-gl-dev.mjs:5191-5192); an empty one has none. The listener now
asks for it.

- Red first in OsirisMap.offline.test.ts, "with CARTO in the style and its tiles answered 404: the
  built-in land and sea at every zoom, CARTO's land never": on the 8dc497a listener zoom 6 painted
  `background, water`; with the check, the pack's ground at 6, 8 and 14.
- Not seen again in a browser. The pictures above stand for this change by reading, not by
  pixels: a refused tile fires no tile event either way, and a CARTO tile that lands with data
  carries a feature index, so the blocked and network-on pictures read the same.

## Not this leg

- The edge strip at network-on zoom 6: CARTO's land colour where MapLibre drew no CARTO tile on
  the globe. It is not the blocked case and the mend does not reach it.
- The pack's borders and names under a blocked CARTO from zoom 6: they still end at 6.
- Tiles that fail after CARTO's first tile has landed show CARTO's land colour, as any missing
  tile does. Read from the code, not seen: no picture here has one tile land and another fail.
  Row 317-4343 carries its mend: such a square shows the pack's own tile.

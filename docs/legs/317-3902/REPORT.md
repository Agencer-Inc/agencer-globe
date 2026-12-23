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

## Not this leg

- The edge strip at network-on zoom 6: CARTO's land colour where MapLibre drew no CARTO tile on
  the globe. It is not the blocked case and the mend does not reach it.

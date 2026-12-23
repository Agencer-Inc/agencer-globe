# 317-4343 REPORT: a square CARTO fails after the hand-off shows the pack's own tile

**After the hand-off, a CARTO square that errors or lands empty now shows the pack's own coast
and sea in that square alone.** Where CARTO's tile landed with data, CARTO's land, water and
streets show as before. This is proven by the test's model map, not seen in a browser: no
picture was taken this leg.

Built on 11b99f1 (master, pull request 10's squash). Fix commit 9a38ca0.

## The fault

On master, `handOverToCarto` (src/lib/basemap.ts) acted on the whole page. When the first CARTO
tile with data landed, it ended the pack's water, land and lakes at zoom 6 for every square and
made CARTO's `background` visible. A `background` layer paints the whole view. After that, any
square whose CARTO tile failed (a refused request, a 5xx, a 404, a warm cache with no network)
showed CARTO's land colour and nothing else: flat land.

## The mend

MapLibre has no switch to turn a layer on or off for one tile, so the square is bounded by
geometry:

- CARTO's land is no longer a `background`. It is a `fill` of a new inline GeoJSON source,
  `carto-squares`, in CARTO's own background paint (`#0e0e0e`, opacity 1), with
  `fill-antialias` off so adjacent squares leave no seam. It keeps CARTO's layer id
  `background`, starts hidden, and draws from zoom 6.
- `carto-squares` holds one polygon per CARTO tile square that landed with data: the tile's
  own web-mercator square, from its canonical z/x/y.
- `handOverToCarto(map)` is now called once when the map is made. It listens to `sourcedata`
  and `error`. A CARTO tile with a feature index adds its square and shows CARTO's land. A
  CARTO tile that lands empty (a vector 404) or fires `error` takes its square away.
- The pack's water, land and lakes draw at every zoom. Where a square is held, CARTO's opaque
  land covers them and CARTO's water draws over it, so the pixels match the old road. Where it
  is not held, the pack's coast and sea show.
- Any `error` listener stops MapLibre printing errors itself (maplibre-gl-shared-dev.mjs:3144),
  so the new listener prints every map error with `console.error`, as MapLibre would.

## Red first

Every test below was run on the unfixed source and watched fail, then passed on the fix.
These runs were on this Mac only, two workers.

| test | on 11b99f1's code | on the fix |
|---|---|---|
| OsirisMap.offline.test.ts, "with CARTO reached, then the network cut: a square CARTO refuses shows the built-in land and sea, the square it reached CARTO's" | RED: Lisbon saw `['background']` (flat land) | GREEN: Lisbon sees the pack's water, land and lakes; Split sees `background, water` |
| OsirisMap.offline.test.ts, "with CARTO reached, then a square answered 404: ..." | RED: Lisbon saw `['background']` | GREEN |
| basemap.test.ts, CARTO's land as a fill of `carto-squares` | RED | GREEN |
| basemap.test.ts, five `handOverToCarto, square by square` cases | RED | GREEN |

- Merge base 11b99f1, before any edit: offline 18 of 18 and basemap 14 of 14 green.
- On the fix: offline 24 of 24, basemap 21 of 21.
- The test's model map gained the square under the camera's centre, the tile `error` event and
  the squares it holds. A new helper, `seenAt`, says what the eye sees at a point. It was proven
  first on a made-up style: right inside and outside a polygon, the stand-in zoom window, and a
  known-wrong background on top. The CARTO-reached case reads through it and keeps its
  expected array byte for byte. The three CARTO-blocked cases and both `tiles=local` cases are
  unchanged.
- Mutants, each killed by the two suites: the feature-index test, the error branch, the
  sourceId filter, the delete, the fill-for-background swap, `fill-antialias` false, the
  error print, and showing CARTO's land on landing.

## What no browser saw

- No picture was taken. The CARTO-reached road is claimed unchanged by reading: CARTO's opaque
  land covers the pack's ground where its tile landed, and CARTO's water draws over it as before.
- A square still loading after the hand-off shows the pack's coast, not flat land.
- A newly landed square may show CARTO's streets over the pack's ground for the frames between
  its tile and its polygon (two worker round trips). This only shows where real land lies outside
  the 1:50m coast. Reasoned, not timed.
- From zoom 6 up, past 85 degrees, the globe's pole cap shows the pack's sea, not CARTO's land.
- A failed child square under a landed ancestor shows that ancestor, which MapLibre draws in
  its place (maplibre-gl-dev.mjs:6306-6323). The renderer's stencil pass was not read.

## Left over

- Debt: a failed child under an ancestor MapLibre has dropped from its cache, or an empty child
  under a held ancestor, still shows flat land in that child square.
- Debt: `carto-squares` grows with every distinct CARTO tile a page lands, and each landing
  re-tiles it in the worker (coalesced).

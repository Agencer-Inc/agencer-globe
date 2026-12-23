# 317-4343 REPORT: a square CARTO fails after the hand-off shows the pack's own tile

**After the hand-off, a CARTO square that errors or lands empty now shows the pack's own coast
and sea in that square alone.** Where CARTO's tile landed with data, CARTO's land, water and
streets show as before. This is proven by the test's model map, not seen in a browser: no
picture was taken this leg.

Built on 11b99f1 (master, pull request 10's squash). Fix commit 9a38ca0; review fixes
08df4dd and b5afa47.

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

## Review fixes (commit 08df4dd)

The review (an outside model, a testing and a performance specialist, and an adversarial
reader) found two P1s and two lesser defects in the first mend. Each was checked against
MapLibre 6.7.0's own source before it was fixed.

- **Squares MapLibre no longer draws painted flat land.** A held square stayed in the source
  at every zoom. MapLibre stands a loaded tile in for a missing one only up to 3 zooms out
  (children, and only those still in view) or 10 zooms in (ancestors)
  (maplibre-gl-dev.mjs:5942-5945, :6148, :6166, :6306). So after a cut, zooming out 4 levels
  painted the deeper squares as flat land. Now each square carries its tile's zoom, and
  CARTO's land has a filter so it paints a square only inside that window.
- **Every landing re-sent the whole set.** `setData` re-indexed every square and reloaded
  every `carto-squares` tile (maplibre-gl-dev.mjs:3712, worker :730-733). The source now
  takes `updateData` diffs by feature id, so MapLibre re-tiles only what a change touches
  (:3731, :3988-3995).
- **Overscaled tiles shared a key.** Past CARTO's maxzoom (14), zooms 15 to 18 are separate
  MapLibre tiles of one square (maplibre-gl-shared-dev.mjs:26243). One failing deleted the
  key another still drew, so CARTO's streets showed over the pack's 1:50m ground. Squares are
  now keyed per tile, overscaled zoom included.
- **CARTO's land was re-shown on every square.** Each call costs a full style pass. It is now
  shown once.

Red first, only on this Mac, two workers. On 5986753's product code with the new tests,
basemap 5 failed / 21 passed and offline 1 failed / 27 passed. On the fix, 54 of 54 passed.
The offline red is "with CARTO reached close in, then the network cut and the view 4 zooms
out": it saw `['background']`, flat land, where the pack's ground belongs. A runtime trace
through the real OsirisMap on the model map showed each diff and each paint.

Mutation covered the 26 guards this leg added or changed: 21 in basemap.ts, and 5 in the
offline model and `seenAt`. Each mutant ran both suites and named its reds, and each restore
was proven by `git hash-object` and `git status`. 25 were killed. The held set's delete
survived, which means a tile that errored and then landed again would never regain its square.
The case "a tile whose square left lands again: the square comes back" (b5afa47) now kills it.
After the batch, both suites pass 55 of 55.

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

- Debt: inside the stand-in window, a held square whose tile MapLibre no longer holds still
  paints flat land. That is an ancestor dropped from its cache, a child that left the view,
  or an empty child under a held ancestor.
- Debt: `carto-squares` keeps one feature per distinct CARTO tile a page lands. Each change is
  now a diff, but the set is never pruned.
- Debt: a zero-byte 200 from CARTO would parse with a feature index and count as landed.
  Whether CARTO ever sends one is unchecked.
- Debt: the pack's ground now draws at every zoom under CARTO's opaque land. That costs
  overdraw and worker tiling, and nobody has measured it.
- Debt: a held square leaves two worker round trips after MapLibre stops drawing its tile, a
  short flash of flat land: the diff (maplibre-gl-dev.mjs:3912-3915), then the tile's reload
  (:3930-3934, :6422, :4017-4020). A new square shows CARTO's streets on the pack's ground for
  the same window before it lands.

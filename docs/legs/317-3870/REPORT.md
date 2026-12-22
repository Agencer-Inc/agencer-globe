# 317-3870 REPORT: the globe meets ruling B (no opening tilt, one border line from zoom 6)

**This leg did not see the change in a browser.** The three pictures are UNPROVEN: the browse
daemon could not start here (below). The proof this leg gives is its tests, each watched red
first, all run on this Mac only, at most 2 workers. CI's run is the judge.

Branch `leg/the-globes-own-base-map-317-3565` (pull request 9), built on 25d4a1e7.

## What changed

- `src/lib/look.ts`: the default look's `restingPitch` is 0, so the first globe view opens
  flat. A new field, `returnPitch`, is the tilt the globe eases to coming back from the flat
  map: 20 on the default look (today's tilt, kept), 0 on the hologram look. The hologram look
  keeps its own resting view, 0.
- `src/components/OsirisMap.tsx`: the way back from the flat map eases to `look.returnPitch`.
  The first view still snaps to `look.restingPitch`.
- `src/lib/basemap.ts`: the pack's `bm-borders` layer ends at zoom 6 when CARTO is in the style,
  as the pack's names and town dots already did. CARTO's `boundary_country_inner` and
  `boundary_country_outline` draw from zoom 6. With `tiles=local` no CARTO layer is in the
  style, so `bm-borders` keeps drawing at every zoom.
- `src/lib/basemap.ts`, from review (f983013, after this report's first commit): the pack's
  `bm-water`, `bm-land` and `bm-lakes` also end at zoom 6 when CARTO is in the style, and
  CARTO's own `background` (its land colour) now draws from 6. Before, real land outside the
  1:50m coast painted as sea under CARTO's streets from zoom 6. With `tiles=local` the pack's
  ground keeps drawing at every zoom.

## The proof, red first

| test | red on 25d4a1e7 | green at |
|---|---|---|
| look.test.ts: gives today's globe when the address names no look | `expected 20 to be +0` | 88e1d04 |
| look.test.ts: gives only the earth on black for look=hologram | `expected undefined to be +0` (no `returnPitch`) | 88e1d04 |
| look.test.ts: gives today's globe for an empty, wrong-case or unknown look | `expected 20 to be +0` | 88e1d04 |
| OsirisMap.offline.test.ts: jumps to the resting tilt on the first setup and eases only on a later projection change | `expected [ [ 'jumpTo', { pitch: 20 } ] ] to deeply equal [ [ 'jumpTo', { pitch: +0 } ] ]` | 88e1d04 |
| OsirisMap.offline.test.ts: one country border line at every zoom > with CARTO in the style: the built-in borders below zoom 6, only CARTO's from 6 | `bm-borders` drawn at 6, 8 and 14 beside CARTO's two border layers | 018de68 |

- The `tiles=local` border case was green on 25d4a1e7 (the pack's borders already drew at every
  zoom there) and stays green: it guards the other road.
- The way back from the flat map: the pin `['easeTo', { pitch: 20, duration: 1200 }]` was not
  changed and now guards the new field's wiring.
- The hologram look opens at pitch 0: the pin `['jumpTo', { pitch: 0 }]` was not changed and
  stays green.
- Mutants, each killed:
  - The way back eased to `restingPitch` again: the case that jumps to the resting tilt went red.
  - `bm-borders` ending at 6 on both roads: the `tiles=local` case went red.
- `npx tsc --noEmit -p .` exits 0 at 018de68.
- The land and sea fix (f983013): OsirisMap.offline.test.ts "one land and sea at every zoom >
  with CARTO in the style: the built-in land and sea below zoom 6, only CARTO's from 6" was
  red on 405a4f4 source (1 failed, 12 passed) and green at f983013 (27/27 with
  basemap.test.ts). Mutants, each killed: the pack's ground with no end and CARTO's background
  skipped again turned that case red; `bm-land` ending on both roads turned the `tiles=local`
  land and sea case red.

## The pictures: UNPROVEN

Each picture needed the browse daemon started with its GPU switch on. Without the switch the
daemon cannot draw WebGL on a Mac, so no map draws (Row 317-3824's report, its LESSON). Before
any build, server or daemon, the start line was checked with `--help`, which starts nothing.
The door refused it in both spellings. On the seat's ruling no other spelling and no other
browser was tried, and nothing was built, served or started.

| picture | command the door refused | the door's words | the look's own (Row 317-3824) |
|---|---|---|---|
| the opening view | `env GSTACK_DISABLE_GPU=off /Users/f1g/.claude/skills/gstack/browse/dist/browse --help`, then `env GSTACK_DISABLE_GPU=off ~/.claude/skills/gstack/browse/dist/browse --help` | `This command requires approval`, both times | default-opening.png, sha256 3401f8bc1a3ef24f1fb5d79c8e10eca136322a9ed96da2ac0733b86e2b1df787 |
| zoom 8 at Split (43.508 N 16.440 E) | the same two lines: the daemon never started | `This command requires approval`, both times | default-z8.png, sha256 f5f438ada217564e1f9caf1953d7caea145b780ccf190ed514ad3397d19012c5 |
| zoom 3 at Split | the same two lines: the daemon never started | `This command requires approval`, both times | UNPROVEN in the look too: it timed out twice |

Nothing is said here about what any of the three would show.

## Next step

The seat files a look of its own, a read, where the browse daemon is admitted as it was for
Row 317-3824. It takes the opening view, zoom 8 and zoom 3 on the fork's landed head, before any
move of the pack's pin.

## Not this leg

- The tilt to 20 when turn-by-turn guidance ends (OsirisMap.tsx, the guidance end) is not the
  opening and is unchanged.
- The pack's pin, the towns' thinning by size and `tiles=local` written by the brain: not
  touched.

# A made-up map, for tests only

Not the earth. Three made-up countries (Westland, Ëastmark, Nordia), one lake, one
border and four towns, written by hand in Natural Earth's own form: its file names,
its mixed-case fields, and extra fields the prepare tool must strip.

- `ne/` is the input, in the form `tools/prepare-basemap.mjs` reads.
- `pack/` is what the tool writes from it, in the form the page serves from
  `/basemap/`. `src/lib/prepare-basemap.test.ts` holds the two together, and
  `src/components/OsirisMap.offline.test.ts` serves `pack/` as the page's own files.

Nothing here is shipped to the page. The real map goes in `public/basemap/`.

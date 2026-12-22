import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PACK_FILES, prepareBasemap, sha256 } from '../../tools/prepare-basemap.mjs';

/**
 * tools/prepare-basemap.mjs turns Natural Earth's files into the five the page
 * serves from /basemap/ (Row 317-3565). Proven on the made-up map in
 * tools/basemap-made-up, never on a download.
 */

const TOOL = fileURLToPath(new URL('../../tools/prepare-basemap.mjs', import.meta.url));
const NE = (f: string) => fileURLToPath(new URL(`../../tools/basemap-made-up/ne/${f}`, import.meta.url));
const PACK = (f: string) => fileURLToPath(new URL(`../../tools/basemap-made-up/pack/${f}`, import.meta.url));
const INPUT_FILES = {
  land: 'ne_50m_land.geojson',
  lakes: 'ne_50m_lakes.geojson',
  borders: 'ne_50m_admin_0_boundary_lines_land.geojson',
  countries: 'ne_50m_admin_0_countries.geojson',
  places: 'ne_10m_populated_places_simple.geojson',
} as const;
type Fc = { type: string; features: Array<{ properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }> };
const madeUp = () => Object.fromEntries(
  Object.entries(INPUT_FILES).map(([k, f]) => [k, JSON.parse(readFileSync(NE(f), 'utf8'))]),
) as Record<keyof typeof INPUT_FILES, Fc>;
const out = (files: Record<string, string>, name: string) => JSON.parse(files[name]) as Fc;

describe('prepareBasemap on the made-up map', () => {
  const files: Record<string, string> = prepareBasemap(madeUp());

  it('writes exactly the five pack files, the same bytes as tools/basemap-made-up/pack', () => {
    expect(Object.keys(files).sort()).toEqual([...PACK_FILES].sort());
    for (const name of PACK_FILES) expect(files[name], name).toBe(readFileSync(PACK(name), 'utf8'));
  });

  it('strips every field to a name and a rank, and the shapes to none', () => {
    for (const name of ['land.json', 'lakes.json', 'borders.json']) {
      for (const f of out(files, name).features) expect(f.properties, name).toEqual({});
    }
    for (const name of ['countries.json', 'places.json']) {
      for (const f of out(files, name).features) expect(Object.keys(f.properties).sort(), name).toEqual(['name', 'rank']);
    }
    expect(JSON.stringify(files)).not.toMatch(/POP_EST|pop_max|featurecla|ISO_A3|nameascii/);
  });

  it('derives each country\'s label point from LABEL_X and LABEL_Y, with its LABELRANK', () => {
    expect(out(files, 'countries.json').features).toEqual([
      { type: 'Feature', properties: { name: 'Westland', rank: 2 }, geometry: { type: 'Point', coordinates: [-20.12346, 0.5] } },
      { type: 'Feature', properties: { name: 'Ëastmark', rank: 3 }, geometry: { type: 'Point', coordinates: [17.5, 15] } },
      { type: 'Feature', properties: { name: 'Nordia', rank: 4 }, geometry: { type: 'Point', coordinates: [32, 12] } },
    ]);
  });

  it('keeps each town at its point, ranked by scalerank, rounded to 5 places (about a metre)', () => {
    expect(out(files, 'places.json').features.map((f) => [f.properties.name, f.properties.rank, f.geometry.coordinates])).toEqual([
      ['Westport', 0, [-20, 1]],
      ['Easton', 2, [18.25, 14.75]],
      ['Nordby', 5, [33.12346, 11.98765]],
      ['Δέλτα', 8, [43, 3]],
    ]);
    expect(out(files, 'land.json').features[0].geometry.coordinates).toEqual([[[-30.12346, -10], [-10, -10], [-10, 10], [-30.12346, 10], [-30.12346, -10]]]);
  });
});

describe('prepareBasemap refuses, by name, what it cannot use', () => {
  it('a country with no LABEL_X', () => {
    const input = madeUp();
    delete input.countries.features[1].properties.LABEL_X;
    expect(() => prepareBasemap(input)).toThrow(/countries: feature 1 has no LABEL_X/);
  });

  it('a town with no scalerank', () => {
    const input = madeUp();
    delete input.places.features[0].properties.scalerank;
    expect(() => prepareBasemap(input)).toThrow(/places: feature 0 has no scalerank/);
  });

  it('a shape of the wrong kind', () => {
    const input = madeUp();
    input.land.features[0].geometry = { type: 'Point', coordinates: [0, 0] };
    expect(() => prepareBasemap(input)).toThrow(/land: feature 0 is a Point/);
  });

  it('reads a field whatever its case, as Natural Earth mixes them', () => {
    const input = madeUp();
    const p = input.countries.features[0].properties;
    p.label_x = p.LABEL_X;
    delete p.LABEL_X;
    expect(out(prepareBasemap(input), 'countries.json').features[0].geometry.coordinates).toEqual([-20.12346, 0.5]);
  });
});

describe('the command line', () => {
  const args = Object.entries(INPUT_FILES).flatMap(([k, f]) => [`--${k}`, NE(f)]);
  const run = (a: string[]) => spawnSync(process.execPath, [TOOL, ...a], { encoding: 'utf8' });

  it('proves itself first, then prints each file\'s sha256, and with no --out writes nothing', () => {
    const r = run(args);
    expect(r.status, r.stderr).toBe(0);
    const lines = r.stdout.trim().split('\n');
    expect(lines.slice(0, 3)).toEqual([
      'self-check sha256("abc"): PASS',
      'self-check known-right made-up input: PASS',
      'self-check known-wrong input refused: PASS',
    ]);
    for (const [k, f] of Object.entries(INPUT_FILES)) {
      expect(lines).toContain(`in  ${k} ${sha256(readFileSync(NE(f)))} ${NE(f)}`);
    }
    for (const name of PACK_FILES) {
      const body = readFileSync(PACK(name));
      expect(lines).toContain(`out ${name} ${body.length} bytes sha256 ${sha256(body)}`);
    }
    expect(lines.at(-1)).toBe('no --out given: nothing written');
  });

  it('refuses a missing input by its flag', () => {
    const r = run(args.slice(2));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/missing --land/);
  });
});

describe('it fetches nothing', () => {
  /** Every module the source names. A read of the text, so it proves itself on a known-wrong one. */
  const specifiers = (src: string) => [...src.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const ALLOWED = ['node:fs', 'node:path', 'node:crypto', 'node:url'];
  const reaches = (src: string) => specifiers(src).filter((s) => !ALLOWED.includes(s)).concat(/\bfetch\s*\(/.test(src) ? ['fetch('] : []);

  it('the reading proves itself on a source that would reach out', () => {
    expect(reaches("import https from 'node:https';\nconst r = await fetch(u);")).toEqual(['node:https', 'fetch(']);
  });

  it('the tool names only file, path, hash and url modules, and never calls fetch', () => {
    expect(reaches(readFileSync(TOOL, 'utf8'))).toEqual([]);
  });
});

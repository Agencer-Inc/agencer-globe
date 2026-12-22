import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/* THE GLOBE'S OWN BASE MAP, prepared (Row 317-3565). Turns Natural Earth's
   files into the five the page serves from /basemap/ (src/lib/basemap.ts
   names them). Run by hand, once, after the download:

     node tools/prepare-basemap.mjs \
       --land ne_50m_land.geojson --lakes ne_50m_lakes.geojson \
       --borders ne_50m_admin_0_boundary_lines_land.geojson \
       --countries ne_50m_admin_0_countries.geojson \
       --places ne_10m_populated_places_simple.geojson \
       --out public/basemap

   It takes file paths and fetches nothing. Every field is stripped to a name
   and a rank, shapes that are not labelled keep none, countries become their
   label points, and every coordinate is rounded to 5 places (about a metre).
   It prints each input's and each output's sha256 for public/basemap/README.md.
   With no --out it writes nothing. */

/** The files the page serves, in the order they are printed. */
export const PACK_FILES = Object.freeze(['land.json', 'lakes.json', 'borders.json', 'countries.json', 'places.json']);
const INPUTS = ['land', 'lakes', 'borders', 'countries', 'places'];

export const sha256 = (body) => createHash('sha256').update(body).digest('hex');

const round = (c) => (typeof c === 'number' ? Math.round(c * 1e5) / 1e5 : c.map(round));

/** Natural Earth mixes UPPER and lower case field names, so a field is found either way. */
function field(input, i, props, name) {
  const key = Object.keys(props).find((k) => k.toLowerCase() === name.toLowerCase());
  if (key === undefined || props[key] === null || props[key] === '') throw new Error(`${input}: feature ${i} has no ${name}`);
  return props[key];
}

function features(input, fc, kinds) {
  if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error(`${input}: not a GeoJSON FeatureCollection`);
  fc.features.forEach((f, i) => {
    const kind = f?.geometry?.type;
    if (!kinds.includes(kind)) throw new Error(`${input}: feature ${i} is a ${kind}, not ${kinds.join(' or ')}`);
  });
  return fc.features;
}

const feature = (properties, type, coordinates) => ({ type: 'Feature', properties, geometry: { type, coordinates: round(coordinates) } });
const collection = (list) => JSON.stringify({ type: 'FeatureCollection', features: list });

/** Natural Earth, parsed, in; the five pack files' text out. */
export function prepareBasemap({ land, lakes, borders, countries, places }) {
  const shapes = (input, fc, kinds) => features(input, fc, kinds).map((f) => feature({}, f.geometry.type, f.geometry.coordinates));
  return {
    'land.json': collection(shapes('land', land, ['Polygon', 'MultiPolygon'])),
    'lakes.json': collection(shapes('lakes', lakes, ['Polygon', 'MultiPolygon'])),
    'borders.json': collection(shapes('borders', borders, ['LineString', 'MultiLineString'])),
    'countries.json': collection(features('countries', countries, ['Polygon', 'MultiPolygon']).map((f, i) => feature(
      { name: String(field('countries', i, f.properties, 'NAME')), rank: Number(field('countries', i, f.properties, 'LABELRANK')) },
      'Point',
      [Number(field('countries', i, f.properties, 'LABEL_X')), Number(field('countries', i, f.properties, 'LABEL_Y'))],
    ))),
    'places.json': collection(features('places', places, ['Point']).map((f, i) => feature(
      { name: String(field('places', i, f.properties, 'name')), rank: Number(field('places', i, f.properties, 'scalerank')) },
      'Point',
      f.geometry.coordinates,
    ))),
  };
}

/** A tiny right input and a wrong one, so the run proves itself before it prints a count. */
function selfCheck(log) {
  const sq = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
  const fc = (props, geometry) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: props, geometry }] });
  const right = {
    land: fc({}, sq), lakes: fc({}, sq), borders: fc({}, { type: 'LineString', coordinates: [[0, 0], [1, 1]] }),
    countries: fc({ NAME: 'A', LABELRANK: 1, LABEL_X: 0.5, LABEL_Y: 0.25 }, sq),
    places: fc({ name: 'B', scalerank: 0 }, { type: 'Point', coordinates: [0.5, 0.5] }),
  };
  const checks = [
    ['sha256("abc")', () => sha256('abc') === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['known-right made-up input', () => JSON.parse(prepareBasemap(right)['countries.json']).features[0].geometry.coordinates.join() === '0.5,0.25'],
    ['known-wrong input refused', () => { try { prepareBasemap({ ...right, countries: fc({ NAME: 'A', LABELRANK: 1 }, sq) }); return false; } catch { return true; } }],
  ];
  for (const [name, check] of checks) {
    const ok = check();
    log(`self-check ${name}: ${ok ? 'PASS' : 'FAIL'}`);
    if (!ok) throw new Error(`self-check failed: ${name}; nothing prepared`);
  }
}

export function main(argv, log = console.log) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--') || argv[i + 1] === undefined) throw new Error(`expected --name path pairs, got ${argv[i]}`);
    flags[argv[i].slice(2)] = argv[i + 1];
  }
  for (const name of INPUTS) if (!flags[name]) throw new Error(`missing --${name} <path>`);
  selfCheck(log);
  const parsed = {};
  for (const name of INPUTS) {
    const body = readFileSync(resolve(flags[name]));
    log(`in  ${name} ${sha256(body)} ${resolve(flags[name])}`);
    parsed[name] = JSON.parse(body.toString('utf8'));
  }
  const files = prepareBasemap(parsed);
  for (const name of PACK_FILES) {
    const body = Buffer.from(files[name], 'utf8');
    log(`out ${name} ${body.length} bytes sha256 ${sha256(body)}`);
  }
  if (!flags.out) { log('no --out given: nothing written'); return; }
  mkdirSync(resolve(flags.out), { recursive: true });
  for (const name of PACK_FILES) writeFileSync(join(resolve(flags.out), name), files[name]);
  log(`wrote ${PACK_FILES.length} files to ${resolve(flags.out)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`prepare-basemap: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}

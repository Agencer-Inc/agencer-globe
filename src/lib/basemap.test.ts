import { describe, expect, it, vi } from 'vitest';
import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from 'maplibre-gl';
import cartoCopy from '../../public/dark-matter-style.json';
import { config } from '../middleware';
import { BASEMAP_FILES, BASEMAP_FLOOR, basemapNetwork, basemapSource, basemapStyle, composeBasemap, handOverToCarto } from './basemap';
import { LOOKS, lookFromAddress, mix } from './look';
import { PACK_FILES } from '../../tools/prepare-basemap.mjs';

/**
 * THE GLOBE'S OWN BASE MAP (Row 317-3565): what the composed style asks the
 * network for, at each zoom, by MapLibre 6.7.0's own rule:
 *  - a source is asked for only while one of its layers is in zoom range and
 *    not hidden (maplibre-gl-shared-dev.mjs:14088-14092; an unused source asks
 *    for nothing, maplibre-gl-dev.mjs:5988-5991);
 *  - a sprite is asked for with the style, at any zoom (maplibre-gl-dev.mjs:14572);
 *  - letters are asked for at the glyphs address only when the style names one;
 *    with none, MapLibre draws them with the Mac's fonts (maplibre-gl-dev.mjs:1560-1566).
 * The ruler is a model of that rule, not MapLibre, so it proves itself first on
 * one style known to ask and one known not to (Law 31).
 */

type Layer = { type: string; source?: string; minzoom?: number; maxzoom?: number; layout?: Record<string, unknown> };
type Source = { url?: string; tiles?: string[]; data?: unknown };
const ORIGIN = 'http://127.0.0.1:7400';
const CARTO = cartoCopy as unknown as StyleSpecification;

const hidden = (l: Layer, z: number) =>
  (typeof l.minzoom === 'number' && z < l.minzoom) ||
  (typeof l.maxzoom === 'number' && z >= l.maxzoom) ||
  l.layout?.visibility === 'none';

/** Every address the style would ask for at zoom z. */
function asksAt(style: StyleSpecification, z: number): string[] {
  const urls: string[] = [];
  if (typeof style.sprite === 'string') urls.push(style.sprite);
  const live = (style.layers as Layer[]).filter((l) => !hidden(l, z));
  if (style.glyphs && live.some((l) => l.type === 'symbol')) urls.push(style.glyphs);
  for (const id of new Set(live.map((l) => l.source).filter((s): s is string => !!s))) {
    const s = style.sources[id] as Source;
    if (typeof s.url === 'string') urls.push(s.url);
    for (const t of s.tiles ?? []) urls.push(t);
    if (typeof s.data === 'string') urls.push(s.data);
  }
  return urls;
}
const offMac = (u: string) => !['127.0.0.1', 'localhost'].includes(new URL(u.replace(/[{}]/g, '_')).hostname);
const offAt = (style: StyleSpecification, z: number) => asksAt(style, z).filter(offMac);

describe('the ruler proves itself first', () => {
  it('known-wrong: CARTO\'s style as the fork ships it asks off the Mac at the opening zoom', () => {
    expect(offAt(CARTO, 1.8).length).toBeGreaterThan(0);
  });

  it('known-right: an all-loopback style asks nothing off the Mac', () => {
    const right = {
      version: 8, glyphs: `${ORIGIN}/f/{fontstack}/{range}.pbf`,
      sources: { a: { type: 'geojson', data: `${ORIGIN}/a.json` } },
      layers: [{ id: 'a', type: 'symbol', source: 'a', layout: { 'text-field': 'x' } }],
    } as StyleSpecification;
    expect(offAt(right, 1.8)).toEqual([]);
  });

  it('reads the zoom range both ways: minzoom 6 maxzoom 9 asks at 6 only', () => {
    const gated = {
      version: 8, sources: { n: { type: 'vector', tiles: ['https://t.example/{z}/{x}/{y}.mvt'] } },
      layers: [{ id: 'n', type: 'line', source: 'n', minzoom: 6, maxzoom: 9 }],
    } as StyleSpecification;
    expect([5.99, 6, 9].map((z) => offAt(gated, z).length)).toEqual([0, 1, 0]);
  });

  it('the validator refuses a broken style and accepts the CARTO copy', () => {
    expect(validateStyleMin({ version: 8, sources: {}, layers: [{ id: 'x', type: 'nope' }] } as never).length).toBeGreaterThan(0);
    expect(validateStyleMin(CARTO)).toEqual([]);
  });
});

describe('the composed style', () => {
  const on = composeBasemap(CARTO, { network: true, origin: ORIGIN });
  const off = composeBasemap(CARTO, { network: false, origin: ORIGIN });

  it('with the network off, asks nothing off the Mac at any zoom', () => {
    for (const z of [1.5, 1.8, 5, 6, 10, 14, 18]) expect(offAt(off, z), `z${z}`).toEqual([]);
  });

  it('with the network on, asks nothing off the Mac below the floor', () => {
    for (const z of [1.5, 1.8, 5, BASEMAP_FLOOR - 0.01]) expect(offAt(on, z), `z${z}`).toEqual([]);
  });

  it('from the floor up, the only addresses off the Mac are CARTO\'s vector tiles', () => {
    for (const z of [BASEMAP_FLOOR, 10, 14]) {
      const asks = offAt(on, z);
      expect(asks.length, `z${z}`).toBeGreaterThan(0);
      for (const u of asks) expect(u).toMatch(/^https:\/\/tiles-[a-d]\.basemaps\.cartocdn\.com\/vectortiles\//);
    }
  });

  it('names no glyphs address, no sprite and no icon, so letters and icons never leave the Mac', () => {
    for (const style of [on, off]) {
      expect(style.glyphs).toBeUndefined();
      expect(style.sprite).toBeUndefined();
      expect((style.layers as Layer[]).filter((l) => l.layout && 'icon-image' in l.layout)).toEqual([]);
    }
  });

  it('is a style MapLibre accepts, both ways', () => {
    expect(validateStyleMin(on)).toEqual([]);
    expect(validateStyleMin(off)).toEqual([]);
  });

  it('keeps every CARTO layer that can show from the floor up, and no other', () => {
    const shownFromFloor = (CARTO.layers as Layer[]).filter((l) => l.type !== 'background' && !(typeof l.maxzoom === 'number' && l.maxzoom <= BASEMAP_FLOOR));
    const cartoIn = (on.layers as Layer[]).filter((l) => l.source === 'carto');
    expect(cartoIn).toHaveLength(shownFromFloor.length);
    expect((off.layers as Layer[]).filter((l) => l.source === 'carto')).toEqual([]);
  });

  it('paints CARTO\'s land as a fill of the squares CARTO landed, in CARTO\'s background paint, seamless, hidden, from the floor up', () => {
    const cartoBackground = (CARTO.layers as Array<Layer & { id: string; paint?: Record<string, unknown> }>).find((l) => l.type === 'background')!;
    const { filter, ...land } = (on.layers as Array<Layer & { id: string; filter?: unknown }>).find((l) => l.id === cartoBackground.id)!;
    expect(filter).toBeDefined();
    expect(land).toEqual({
      id: cartoBackground.id, type: 'fill', source: 'carto-squares', minzoom: BASEMAP_FLOOR,
      layout: { visibility: 'none' },
      paint: { 'fill-color': cartoBackground.paint!['background-color'], 'fill-opacity': cartoBackground.paint!['background-opacity'], 'fill-antialias': false },
    });
    expect(on.sources['carto-squares']).toEqual({ type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    expect(off.sources['carto-squares']).toBeUndefined();
  });

  it('keeps the pack\'s land and sea at every zoom', () => {
    for (const id of ['bm-water', 'bm-land', 'bm-lakes']) {
      const l = (on.layers as Array<Layer & { id: string }>).find((x) => x.id === id)!;
      expect([l.minzoom, l.maxzoom], id).toEqual([undefined, undefined]);
    }
  });

  it('paints a square only at zooms where MapLibre may draw its tile: its own, up to 3 out and 10 in', () => {
    const land = (on.layers as Array<Layer & { id: string; filter?: unknown }>).find((l) => l.id === 'background')!;
    // MapLibre's own filter, at the integer zoom it evaluates filters at.
    const { filter } = featureFilter(land.filter as never, 'layers[0].filter');
    const paints = (z: number, view: number) => filter({ zoom: view }, { type: 3, properties: { z }, geometry: [] } as never);
    expect([4, 5, 8, 18, 19].map((view) => paints(8, view))).toEqual([false, true, true, true, false]);
    expect([paints(12, 8), paints(6, 17), paints(14, 16)]).toEqual([false, false, true]);
  });
});

describe('the base map in a look of the table', () => {
  type Painted = Layer & { id: string; paint?: Record<string, unknown> };
  const worn = (search: string, network = true) => composeBasemap(CARTO, { network, origin: ORIGIN, worn: lookFromAddress(search).worn });
  const paintOf = (style: StyleSpecification, id: string) => (style.layers as Painted[]).find((l) => l.id === id)?.paint ?? {};

  it.each(Object.entries(LOOKS))('%s: sea, land, coast, borders and names take the row, in the pack\'s map and in CARTO\'s', (name, row) => {
    const style = worn(`?look=${name}`);
    const border = row.paper ? mix(row.land, row.border, 0.34) : row.border;
    expect(paintOf(style, 'bm-water')).toEqual({ 'background-color': row.sea });
    expect(paintOf(style, 'bm-land')).toEqual({ 'fill-color': row.land, 'fill-outline-color': row.coast });
    expect(paintOf(style, 'bm-lakes')).toEqual({ 'fill-color': row.sea, 'fill-outline-color': row.coast });
    expect(paintOf(style, 'bm-borders')['line-color']).toBe(border);
    expect(paintOf(style, 'bm-country-label')).toMatchObject({ 'text-color': row.ink, 'text-halo-color': row.land });
    expect(paintOf(style, 'background')['fill-color']).toBe(row.land);
    expect(paintOf(style, 'water')).toMatchObject({ 'fill-color': row.sea, 'fill-outline-color': row.coast });
    expect(paintOf(style, 'boundary_country_inner')['line-color']).toBe(border);
    expect(paintOf(style, 'watername_sea')).toMatchObject({ 'text-color': row.ink, 'text-halo-color': row.sea });
    expect(validateStyleMin(style)).toEqual([]);
  });

  it('leaves no colour of the dark map: every colour of every layer is one of the row\'s, or clear', () => {
    const row = LOOKS.white;
    const ours = new Set<unknown>([row.sea, row.land, row.border, row.coast, row.ink, mix(row.land, row.border, 0.45), 'transparent']);
    // CARTO's icons are taken out of the composed style, so their colour paints nothing.
    const others = (worn('?look=white').layers as Painted[]).flatMap((l) =>
      Object.entries(l.paint ?? {}).filter(([k, v]) => k.endsWith('-color') && k !== 'icon-color' && !ours.has(v)).map(([k, v]) => `${l.id} ${k} ${JSON.stringify(v)}`));
    expect(others).toEqual([]);
    expect(paintOf(worn('?look=white'), 'water_shadow')['fill-color']).toBe('transparent');
  });

  it('turns to another look at once, with no fade; the page without a look keeps the map\'s own', () => {
    expect(worn('?look=white').transition).toEqual({ duration: 0, delay: 0 });
    expect(composeBasemap(CARTO, { network: true, origin: ORIGIN })).not.toHaveProperty('transition');
  });

  it('changes colours only: with them set aside, the style is the one the page has without a look', () => {
    const plain = ({ transition: _fade, ...style }: StyleSpecification) => ({
      ...style,
      layers: (style.layers as Painted[]).map((l) => ({ ...l, paint: Object.fromEntries(Object.entries(l.paint ?? {}).filter(([k]) => !k.endsWith('-color'))) })),
    });
    for (const network of [true, false]) expect(plain(worn('?look=blue', network))).toEqual(plain(composeBasemap(CARTO, { network, origin: ORIGIN })));
  });

  it('is read from the page\'s address; without a look, the hologram included, the style is as it was', () => {
    expect(basemapStyle('?look=dark', ORIGIN)).toEqual(worn('?look=dark'));
    const asItWas = composeBasemap(CARTO, { network: true, origin: ORIGIN });
    for (const search of ['', '?look=', '?look=hologram', '?ground=%23ffffff']) expect(basemapStyle(search, ORIGIN), search).toEqual(asItWas);
  });
});

describe('handOverToCarto, square by square', () => {
  type Ev = Record<string, unknown>;
  type Feature = { id?: unknown; properties: Record<string, unknown>; geometry: { coordinates: number[][][] } };
  type Sent = { setData?: { features: Feature[] }; updateData?: { add?: Feature[]; remove?: unknown[] } };
  /** A map that records what the hand-off asks of it. */
  function standIn() {
    const listeners: Record<string, Array<(e: Ev) => void>> = {};
    const drawn: Sent[] = [];
    const layout: unknown[][] = [];
    const map = {
      on: (type: string, fn: (e: Ev) => void) => { (listeners[type] ??= []).push(fn); return map; },
      getSource: (id: string) => (id === 'carto-squares'
        ? { setData: (d: never) => { drawn.push({ setData: d }); }, updateData: (d: never) => { drawn.push({ updateData: d }); } }
        : undefined),
      getLayer: (id: string) => (id === 'background' ? { id } : undefined),
      setLayoutProperty: (...a: unknown[]) => { layout.push(a); return map; },
    };
    handOverToCarto(map as never);
    const fire = (type: string, e: Ev) => { for (const fn of listeners[type] ?? []) fn(e); };
    /** The source's features after every call, removes before adds (maplibre-gl-dev.mjs:3387-3403). */
    const features = () => {
      let byId = new Map<unknown, Feature>();
      for (const { setData, updateData } of drawn) {
        if (setData) byId = new Map(setData.features.map((f, i) => [f.id ?? i, f]));
        for (const id of updateData?.remove ?? []) byId.delete(id);
        for (const f of updateData?.add ?? []) byId.set(f.id, f);
      }
      return [...byId.values()];
    };
    const squares = () => features().map((f) => f.geometry.coordinates[0]);
    return { fire, drawn, layout, squares, features };
  }
  /** A CARTO tile; past CARTO's maxzoom MapLibre overscales one square to deeper tiles. */
  const tile = (z: number, x: number, y: number, data = true, overscaledZ = z) => ({ tileID: { overscaledZ, canonical: { z, x, y } }, latestFeatureIndex: data ? {} : null });
  /** The web-mercator top edge of the world, the north of every y=0 square. */
  const TOP = 85.0511287798066;
  const close = (ring: number[][] | undefined, want: number[][]) => {
    expect(ring).toHaveLength(want.length);
    want.forEach(([lng, lat], i) => { expect(ring![i][0]).toBeCloseTo(lng, 9); expect(ring![i][1]).toBeCloseTo(lat, 9); });
  };

  it('a CARTO tile with data draws its own square and shows CARTO\'s land; landing again draws nothing new', () => {
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(1, 0, 0) });
    expect(m.squares()).toHaveLength(1);
    close(m.squares()[0], [[-180, 0], [0, 0], [0, TOP], [-180, TOP], [-180, 0]]);
    expect(m.layout).toEqual([['background', 'visibility', 'visible']]);
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(1, 0, 0) });
    expect(m.drawn).toHaveLength(1);
  });

  it('a held square whose tile errors leaves, and the error is printed', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(2, 1, 1) });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(2, 3, 3) });
    const refused = new Error('refused');
    m.fire('error', { error: refused, sourceId: 'carto', tile: tile(2, 1, 1, false) });
    expect(m.squares()).toHaveLength(1);
    close(m.squares()[0], [[90, -TOP], [180, -TOP], [180, -66.51326044311186], [90, -66.51326044311186], [90, -TOP]]);
    expect(err).toHaveBeenCalledWith(refused);
    err.mockRestore();
  });

  it('a held square whose tile lands empty (a 404) leaves', () => {
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(3, 4, 2) });
    expect(m.squares()).toHaveLength(1);
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(3, 4, 2, false) });
    expect(m.drawn).toHaveLength(2);
    expect(m.squares()).toEqual([]);
  });

  it('another source, a tile-less event or a square never held changes nothing', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'bm-land', tile: tile(1, 0, 0) });
    m.fire('sourcedata', { sourceId: 'carto' });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(4, 1, 1, false) });
    m.fire('error', { error: new Error('x'), sourceId: 'terrain', tile: tile(1, 0, 0) });
    m.fire('error', { error: new Error('y'), sourceId: 'carto', tile: tile(4, 1, 1) });
    expect(m.drawn).toEqual([]);
    expect(m.layout).toEqual([]);
    err.mockRestore();
  });

  it('every map error is printed, as MapLibre prints it when nobody listens', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = standIn();
    const a = new Error('style');
    const b = new Error('terrain tile');
    m.fire('error', { error: a });
    m.fire('error', { error: b, sourceId: 'terrain', tile: tile(1, 0, 0) });
    expect(err.mock.calls).toEqual([[a], [b]]);
    err.mockRestore();
  });

  it('sends MapLibre each change alone, by the square\'s id, never every square held', () => {
    const m = standIn();
    for (const x of [0, 1, 2]) m.fire('sourcedata', { sourceId: 'carto', tile: tile(9, x, 200) });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(9, 1, 200, false) });
    expect(m.drawn.map((c) => [c.setData, c.updateData?.add?.length ?? 0, c.updateData?.remove?.length ?? 0])).toEqual([
      [undefined, 1, 0], [undefined, 1, 0], [undefined, 1, 0], [undefined, 0, 1],
    ]);
    expect(m.drawn[3].updateData?.remove).toEqual([m.drawn[1].updateData?.add?.[0].id]);
    expect(m.squares()).toHaveLength(2);
  });

  it('each square carries the zoom its tile landed at, which CARTO\'s land reads', () => {
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(9, 0, 200) });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(1, 0, 0, true, 16) });
    expect(m.features().map((f) => f.properties)).toEqual([{ z: 9 }, { z: 16 }]);
    close(m.squares()[1], [[-180, 0], [0, 0], [0, TOP], [-180, TOP], [-180, 0]]);
  });

  it('tiles past CARTO\'s maxzoom are squares of their own: one failing keeps the land of another', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(14, 8940, 5970) });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(14, 8940, 5970, true, 15) });
    expect(m.squares()).toHaveLength(2);
    m.fire('error', { error: new Error('refused'), sourceId: 'carto', tile: tile(14, 8940, 5970, false, 16) });
    expect(m.squares()).toHaveLength(2);
    m.fire('error', { error: new Error('refused'), sourceId: 'carto', tile: tile(14, 8940, 5970, false, 15) });
    expect(m.features().map((f) => f.properties.z)).toEqual([14]);
    err.mockRestore();
  });

  it('a tile whose square left lands again: the square comes back', () => {
    const m = standIn();
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(5, 3, 7) });
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(5, 3, 7, false) });
    expect(m.squares()).toEqual([]);
    m.fire('sourcedata', { sourceId: 'carto', tile: tile(5, 3, 7) });
    expect(m.squares()).toHaveLength(1);
  });

  it('shows CARTO\'s land once, however many squares land', () => {
    const m = standIn();
    for (const x of [0, 1, 2]) m.fire('sourcedata', { sourceId: 'carto', tile: tile(9, x, 200) });
    expect(m.layout).toEqual([['background', 'visibility', 'visible']]);
  });
});

describe('the built-in files', () => {
  const local = (style: StyleSpecification) =>
    Object.values(style.sources).map((s) => (s as Source).data).filter((d): d is string => typeof d === 'string');

  it('are exactly the files the prepare tool writes, under /basemap/ on the page\'s own origin', () => {
    const names = local(composeBasemap(CARTO, { network: false, origin: ORIGIN })).map((u) => {
      expect(u.startsWith(`${ORIGIN}/basemap/`)).toBe(true);
      return u.slice(`${ORIGIN}/basemap/`.length);
    });
    expect(names.sort()).toEqual(Object.values(BASEMAP_FILES).sort());
    expect([...PACK_FILES].sort()).toEqual(Object.values(BASEMAP_FILES).sort());
  });

  it('are left alone by the analytics middleware (a matched path costs two analytics calls)', () => {
    const matches = (path: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(path));
    // The matcher proves itself: a page is counted, a .geojson asset would be.
    expect(matches('/')).toBe(true);
    expect(matches('/basemap/land.geojson')).toBe(true);
    for (const f of Object.values(BASEMAP_FILES)) expect(matches(`/basemap/${f}`), f).toBe(false);
  });
});

describe('the address word', () => {
  it('reads tiles=local, and any other value, as built-in only; no word as network on', () => {
    expect(basemapNetwork('')).toBe(true);
    expect(basemapNetwork('?control=1&look=hologram')).toBe(true);
    expect(basemapNetwork('?control=1&tiles=local')).toBe(false);
    expect(basemapNetwork('?tiles=lcoal')).toBe(false);
    expect(basemapNetwork('?tiles=')).toBe(false);
  });

  it('names whose map it is: CARTO in its own words, the pack alone, the satellite', () => {
    expect(basemapSource('?menus=none', false)).toBe('© CARTO, © OpenStreetMap contributors');
    expect(basemapSource('?tiles=local', false)).toBe('Natural Earth');
    // LOCAL ONLY leaves the satellite out, so it names no one it does not show.
    expect(basemapSource('?tiles=local', true)).toBe('Natural Earth');
    expect(basemapSource('', true)).toBe('Esri World Imagery');
  });

  it('is what the page\'s own entry reads', () => {
    expect(offAt(basemapStyle('?control=1&tiles=local', ORIGIN), 14)).toEqual([]);
    expect(offAt(basemapStyle('?control=1', ORIGIN), 14).length).toBeGreaterThan(0);
    expect(offAt(basemapStyle('?control=1', ORIGIN), 1.8)).toEqual([]);
  });
});

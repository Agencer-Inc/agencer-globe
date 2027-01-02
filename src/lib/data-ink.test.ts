import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { latest, normalizePropertyExpression } from '@maplibre/maplibre-gl-style-spec';
import { dataInk, dressData, dressPopup } from './data-ink';
import { genericLayers } from './layers-catalog';
import { circlePaint, labelPaint } from './layer-paint';
import { contrast as contrastOf, LOOKS, mix, wearing, type LookName } from './look';
import { OWN_ROWS } from './own-rows.fixture';
import { MAP_DEFAULTS } from './map-palette';

const worn = (name: LookName) => wearing(name).worn!;
const LIGHT: LookName[] = ['white', 'wmono', 'wpaper'];

/** A map that keeps what it is told, layer by layer. */
function plainMap() {
  const layers = new Map<string, Record<string, unknown>>();
  const map = {
    addLayer: vi.fn((layer: { id: string; paint?: Record<string, unknown> }) => { layers.set(layer.id, { ...layer.paint }); return map; }),
    setPaintProperty: vi.fn((id: string, key: string, value: unknown) => { layers.get(id)![key] = value; return map; }),
    getLayer: (id: string) => layers.get(id),
  };
  return { map, layers, raw: { add: map.addLayer, set: map.setPaintProperty }, dress: (name?: LookName) => dressData(map as never, name && worn(name)) };
}
const add = (map: unknown, id: string, paint?: Record<string, unknown>) => (map as { addLayer(l: unknown): void }).addLayer({ id, type: 'circle', source: 's', ...(paint ? { paint } : {}) });
const set = (map: unknown, id: string, key: string, value: unknown) => (map as { setPaintProperty(i: string, k: string, v: unknown): void }).setPaintProperty(id, key, value);

const QUAKE = ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, '#F9A825', 6, '#D32F2F'];

describe('the data layers in a look', () => {
  it('with no look every layer and every colour goes on as it is', () => {
    const { map, raw, dress } = plainMap();
    dress();
    const layer = { id: 'eq', type: 'circle', source: 's', paint: { 'circle-color': QUAKE, 'circle-stroke-color': '#000' } };
    (map as unknown as { addLayer(l: unknown): void }).addLayer(layer);
    expect(raw.add.mock.calls[0][0]).toBe(layer);
    set(map, 'eq', 'circle-color', '#00E5FF');
    expect(raw.set).toHaveBeenLastCalledWith('eq', 'circle-color', '#00E5FF', undefined);
  });

  it('on a light look: the darker value inside any expression, the ring and the halo in the land\'s colour', () => {
    const { map, layers, dress } = plainMap();
    dress('white');
    add(map, 'eq', { 'circle-color': QUAKE, 'circle-stroke-color': '#04040A', 'circle-opacity': 0.5 });
    add(map, 'eq-label', { 'text-color': '#f9a825', 'text-halo-color': '#000' });
    expect(layers.get('eq')).toEqual({ 'circle-color': ['interpolate', ['linear'], ['get', 'magnitude'], 2.5, '#9D6204', 6, '#D32F2F'], 'circle-stroke-color': '#FBFBF9', 'circle-opacity': 0.5 });
    expect(layers.get('eq-label')).toEqual({ 'text-color': '#9D6204', 'text-halo-color': '#FBFBF9' });
  });

  it('a colour that comes with the row is looked up by the map, whatever its case, and an unknown one stays', () => {
    const { map, layers, dress } = plainMap();
    dress('white');
    add(map, 'balloon', { 'circle-color': ['get', 'color'] });
    // Read as MapLibre reads it, one row at a time.
    const paint = normalizePropertyExpression(layers.get('balloon')!['circle-color'] as never, 'circle-color', latest.paint_circle['circle-color'] as never);
    const drawn = (color: string) => String(paint.evaluate({ zoom: 2 }, { type: 1, properties: { color } } as never));
    const as = (hex: string) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',')},1)`;
    expect(['#00E5FF', '#00e5ff', '#123456'].map(drawn)).toEqual(['#007A99', '#007A99', '#123456'].map(as));
  });

  it('a change of look starts from the colours as the page wrote them, those of every later frame too', () => {
    const { map, layers, raw, dress } = plainMap();
    const data = dress('blue');
    add(map, 'arc', { 'line-color': '#00E5FF', 'line-width': 2 });
    add(map, 'gone', { 'line-color': '#00E5FF' });
    layers.delete('gone');
    expect(layers.get('arc')!['line-color']).toBe('#00E5FF');
    data.wear(worn('white'));
    expect(layers.get('arc')).toEqual({ 'line-color': '#007A99', 'line-width': 2 });
    set(map, 'arc', 'line-color', '#FFD700');
    set(map, 'arc', 'line-width', 4);
    expect(layers.get('arc')).toEqual({ 'line-color': '#816E03', 'line-width': 4 });
    data.wear(worn('dark'));
    expect(layers.get('arc')).toEqual({ 'line-color': '#FFD700', 'line-width': 4 });
    expect(raw.set.mock.calls.map(([id]) => id)).not.toContain('gone');
  });

  it('a layer that did not come through addLayer, the base map\'s, keeps the value it is given', () => {
    const { map, layers, dress } = plainMap();
    layers.set('bm-country-label', {});
    dress('white');
    set(map, 'bm-country-label', 'text-halo-color', '#000');
    expect(layers.get('bm-country-label')).toEqual({ 'text-halo-color': '#000' });
  });

  it.each(['blue', 'white', 'dark', 'wmono', 'dmono'] as const)('a dropped pin on %s is the look\'s own dot, its name in the look\'s ink', (name) => {
    const { map, layers, dress } = plainMap();
    dress(name);
    add(map, 'dropped-pins-dot', { 'circle-color': '#00E5FF', 'circle-stroke-color': '#FFFFFF' });
    add(map, 'dropped-pins-label', { 'text-color': '#00E5FF', 'text-halo-color': '#04040A' });
    const row = LOOKS[name];
    expect(layers.get('dropped-pins-dot')).toEqual({ 'circle-color': row.dot, 'circle-stroke-color': row.land });
    expect(layers.get('dropped-pins-label')).toEqual({ 'text-color': row.ink, 'text-halo-color': row.land });
  });
});

describe('the lines that the page draws in black', () => {
  const src = readFileSync(join(__dirname, '../components/OsirisMap.tsx'), 'utf8').replace(/\r\n/g, '\n');
  /** What the page writes for a layer of these two kinds: its own colour, or none, which is the engine's black. */
  const drawn = [...src.matchAll(/id: '((?:cyber|network)-[a-z-]+)', type: '(line|circle)'[^\n]*paint: \{([\s\S]*?)\n {6}\}\}/g)].map(([, id, type, paint]) => ({ id, key: `${type}-color`, colour: new RegExp(`'${type}-color': '(#[0-9a-f]+)'`, 'i').exec(paint)?.[1] }));

  it('the reading finds them (Law 31)', () => {
    expect(drawn.map(({ id }) => id)).toEqual(expect.arrayContaining(['cyber-arcs-core', 'cyber-heads', 'network-mesh-core']));
    expect(drawn.length).toBeGreaterThanOrEqual(9);
  });

  it.each(['blue', 'dark', 'dmono', 'white'] as const)('can be seen on the %s globe, over land and sea', (name) => {
    for (const { id, key, colour } of drawn) {
      const { map, layers, dress } = plainMap();
      dress(name);
      add(map, id, colour === undefined ? { 'line-width': 1 } : { [key]: colour });
      const shown = (layers.get(id)?.[key] ?? '#000000') as string;
      expect(Math.min(contrastOf(shown, LOOKS[name].land), contrastOf(shown, LOOKS[name].sea)), `${id} ${shown}`).toBeGreaterThan(4.5);
    }
  });

  it('go with the next look on the map that runs, and stay as the page wrote them where it wears none', () => {
    const { map, layers, dress } = plainMap(), { wear } = dress('blue');
    add(map, 'network-mesh-core', { 'line-width': 1 });
    wear(worn('white'));
    expect(layers.get('network-mesh-core')).toEqual({ 'line-width': 1, 'line-color': LOOKS.white.ink });
    const bare = plainMap();
    bare.dress();
    add(bare.map, 'network-mesh-core', { 'line-width': 1 });
    expect(bare.layers.get('network-mesh-core')).toEqual({ 'line-width': 1 });
  });
});

// ── CAN IT BE SEEN ──
// Every colour the page draws data with, read where it is written, so a new pale one goes red here.

const light = (hex: string) => {
  const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG's contrast of two colours, 1 to 21. */
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const read = (path: string) => readFileSync(join(__dirname, '..', path), 'utf8');
const coloursIn = (text: string) => new Set((text.match(HEX) ?? []).map((c) => c.toLowerCase()));

const handWritten = [...read('components/OsirisMap.tsx').matchAll(/'(?:circle|line|fill|text)-color': ?([\s\S]*?)(?='[a-z-]+':|\})/g)].map((m) => m[1]).join(' ');
const DRAWN: Record<string, Set<string>> = {
  'the layers written by hand': coloursIn(handWritten),
  'the catalogue\'s layers': coloursIn(JSON.stringify(genericLayers().flatMap(({ paint }) => [circlePaint(paint)['circle-color'], labelPaint(paint)['text-color']]))),
  'the planes, the cameras and the satellites': coloursIn(JSON.stringify(MAP_DEFAULTS)),
  'the satellites\' feed': coloursIn(read('app/api/satellites/route.ts')),
  'the devices of a sweep': coloursIn(read('lib/osint-utils.ts')),
  'the shapes': coloursIn(read('lib/draw.ts')),
};
/** The night is a shade on the globe, the casing the light line round a route: neither is a mark. */
const NO_MARK = ['#000022', '#0d0030', '#001014'];

describe('on a light look every data colour can be seen', () => {
  it('the readings find the colours (Law 31)', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#00e5ff', LOOKS.white.sea)).toBeLessThan(1.5);
    for (const [name, wanted] of Object.entries({ 'the layers written by hand': '#26c6da', 'the catalogue\'s layers': '#b3e5fc', 'the planes, the cameras and the satellites': '#ff9500', 'the satellites\' feed': '#90ee90', 'the devices of a sweep': '#39ff14', 'the shapes': '#ab47bc' })) {
      expect([...DRAWN[name]], name).toContain(wanted);
    }
  });

  it.each(LIGHT.flatMap((name) => Object.keys(DRAWN).map((what) => [what, name] as const)))('%s, on %s', (what, name) => {
    const pale = [...DRAWN[what]].filter((c) => !NO_MARK.includes(c)).map((c) => [c, dataInk(c, worn(name))])
      .filter(([, shown]) => Math.min(contrast(shown, LOOKS[name].sea), contrast(shown, LOOKS[name].land)) < 3);
    expect(pale).toEqual([]);
  });

  // The app makes a look out of any colour that he names, so there is no table of these: each is reckoned.
  const own = (name: keyof typeof OWN_ROWS) => wearing(OWN_ROWS[name].light ? 'white' : 'dark', undefined, OWN_ROWS[name].globe).worn!;
  it.each(Object.keys(OWN_ROWS) as (keyof typeof OWN_ROWS)[])('in a colour of his own: %s', (name) => {
    const { sea, land } = OWN_ROWS[name].globe;
    const lost = Object.values(DRAWN).flatMap((set) => [...set]).filter((c) => !NO_MARK.includes(c)).map((c) => [c, dataInk(c, own(name))])
      .filter(([, shown]) => Math.min(contrast(shown, sea), contrast(shown, land)) < 3);
    expect(lost).toEqual([]);
  });

  it('a colour that comes with the row of the data is in the table that the map is given, where it has to give way', () => {
    // The map looks those up by itself and cannot reckon, so one that the table does not name would stay as it is.
    const withARow = ['the planes, the cameras and the satellites', 'the satellites\' feed', 'the devices of a sweep', 'the shapes'].flatMap((what) => [...DRAWN[what]]);
    for (const name of Object.keys(OWN_ROWS) as (keyof typeof OWN_ROWS)[]) {
      const worn = own(name);
      expect(withARow.filter((c) => dataInk(c, worn).toLowerCase() !== c && worn.data![c] === undefined), name).toEqual([]);
    }
    // A layer's own colour that no table names, long or short, is reckoned as it is drawn.
    expect([dataInk('#FFF2CC', own('coral')), dataInk('#ffc', own('coral')), dataInk('rgba(0,0,0,0.5)', own('coral')), dataInk('#FFF2CC', worn('white'))].map((c) => c === '#FFF2CC' || c === '#ffc' || c === 'rgba(0,0,0,0.5)')).toEqual([false, false, true, true]);
  });

  it('a dark look keeps every one as it is', () => {
    for (const name of ['blue', 'dark', 'dmono', 'dpaper'] as const) expect(dataInk('#00E5FF', worn(name))).toBe('#00E5FF');
    expect(dataInk('#00E5FF', undefined)).toBe('#00E5FF');
  });
});

// ── THE POPUPS ──

/** A popup of plain elements, one for each style string, and their styles now. */
function popupOf(...written: string[]) {
  const now = [...written];
  const els = written.map((_, i) => ({ dataset: {}, getAttribute: () => now[i], setAttribute: (_name: string, value: string) => { now[i] = value; } }));
  const popup = { querySelectorAll: () => els } as unknown as Element;
  return { now, wear: (name?: LookName) => dressPopup(popup, name && worn(name)) };
}
const GLASS = 'background:rgba(12,14,26,0.95);border:1px solid #FF950040;';

describe('a popup in a look', () => {
  it('is glass of the land\'s colour on a light look, and as it was written with no look or a dark one', () => {
    const { now, wear } = popupOf(GLASS, 'opacity:0.6;color:#E8E6E0;', 'background:rgba(255,255,255,0.06);');
    const written = [...now];
    wear();
    expect(now).toEqual(written);
    wear('white');
    // The two digits after a colour say how much of it is seen: they stay.
    expect(now[0]).toMatch(/^background:rgba\(251,251,249,0\.95\);border:1px solid #[0-9a-f]{6}40;$/);
    expect(now[1]).toMatch(/^color:#[0-9a-f]{6};$/);
    expect(now[2]).toBe('background:rgba(0,0,0,0.06);');
    const white = [...now];
    wear('white');
    expect(now).toEqual(white);
    wear('dark');
    expect(now).toEqual(written);
  });

  const map = read('components/OsirisMap.tsx');
  const popups = map.slice(map.indexOf('// ── POPUP HELPER ──'), map.lastIndexOf('popup(coords, `'));
  // Those written in the popups themselves, and those that come with the row.
  const words = new Set([...coloursIn(popups), ...DRAWN['the satellites\' feed'], ...DRAWN['the devices of a sweep']]);

  it('the reading finds the popups\' colours (Law 31)', () => {
    for (const wanted of ['#e8e6e0', '#8a8880', '#ffb300', '#7fe9ff', '#39ff14', '#666']) expect([...words]).toContain(wanted);
  });

  it.each(LIGHT)('every colour of its words can be read on %s, on a box of its own tint too', (name) => {
    const { land } = LOOKS[name];
    const pale = [...words].map((c) => {
      const { now, wear } = popupOf(`color:${c};`);
      wear(name);
      const shown = now[0].slice('color:'.length, -1);
      return [c, shown, Math.min(contrast(shown, land), contrast(shown, mix(land, shown, 0.15)))] as const;
    }).filter(([, , reads]) => !(reads >= 4.5));
    expect(pale).toEqual([]);
  });

  it.each(LIGHT)('the generic popup and the close cross too, on %s', (name) => {
    // The rules of globals.css that name this look, one after the other as the browser reads them.
    const rules = [...read('app/globals.css').matchAll(/^html[^{\n]*\{[^}]*\}/gm)].map(([rule]) => rule).filter((rule) => rule.includes(`[data-look="${name}"]`));
    const last = (what: RegExp) => rules.flatMap((rule) => [...rule.matchAll(what)]).at(-1)!.slice(1);
    const glass = '#' + last(/\.gen-popup \{ background: rgba\((\d+), (\d+), (\d+)/g).map((v) => Number(v).toString(16).padStart(2, '0')).join('');
    expect(contrast(glass, LOOKS[name].land)).toBeLessThan(1.02);
    for (const ink of ['text-primary', 'text-muted', 'gold-primary']) {
      const [colour] = last(new RegExp(`--${ink}: (#[0-9A-F]{6})`, 'g'));
      // The licence line is the muted colour at three quarters (.gen-popup-licence).
      expect(contrast(ink === 'text-muted' ? mix(glass, colour, 0.75) : colour, glass), ink).toBeGreaterThanOrEqual(4.5);
    }
  });
});

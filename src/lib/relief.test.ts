import { describe, expect, it } from 'vitest';
import { BASEMAP_FLOOR, basemapStyle } from './basemap';
import { dressData } from './data-ink';
import { contrast, LOOKS, onLight, wearing, type LookName, type OwnRow } from './look';
import { OWN_ROWS } from './own-rows.fixture';
import { NEAR, RELIEF_LAYERS, RELIEF_SOURCE, reliefColour, SHADE_LAYER, showRelief, slopeColours } from './relief';

/** A map that keeps its layers in the order in which they are drawn, as the engine does. */
function mapWith(search: string) {
  const sources: Record<string, unknown> = {};
  const layers = basemapStyle(search, '').layers.map((l) => ({ ...l })) as { id: string; layout?: Record<string, unknown>; paint?: Record<string, unknown>; minzoom?: number; maxzoom?: number }[];
  const at = (id: string) => layers.findIndex((l) => l.id === id);
  return {
    sources, layers, at,
    getSource: (id: string) => sources[id],
    addSource: (id: string, source: unknown) => { sources[id] = source; },
    getLayer: (id: string) => layers[at(id)],
    addLayer: (layer: { id: string }, before?: string) => { layers.splice(before === undefined ? layers.length : at(before), 0, layer); },
    setLayoutProperty: (id: string, name: string, value: unknown) => { layers[at(id)].layout = { ...layers[at(id)].layout, [name]: value }; },
    setPaintProperty: (id: string, name: string, value: unknown) => { layers[at(id)].paint = { ...layers[at(id)].paint, [name]: value }; },
  };
}
const asMap = (m: ReturnType<typeof mapWith>) => m as unknown as Parameters<typeof showRelief>[0];
/** The colours of the tint from the foot of a hill to a peak, without the first one, which is clear. */
const heights = (name: LookName) => (reliefColour(wearing(name).worn) as unknown[]).slice(3).filter((v): v is string => typeof v === 'string').slice(1);

describe('the mountains from far away', () => {
  it('tints the land at every zoom of the built-in map, over the land and under its lakes, borders and names', () => {
    const map = mapWith('?look=blue&tiles=local');
    showRelief(asMap(map), true, false, wearing('blue').worn);
    const mine = map.getLayer(RELIEF_LAYERS[0]);
    expect(map.at(RELIEF_LAYERS[0])).toBe(map.at('bm-land') + 1);
    expect(mine).toMatchObject({ type: 'color-relief', source: RELIEF_SOURCE, layout: { visibility: 'visible' } });
    expect(mine.minzoom ?? 0).toBe(0);
    expect(mine.maxzoom).toBeUndefined();
    expect(map.getLayer(RELIEF_LAYERS[1])).toBeUndefined();
  });

  it('goes on over CARTO\'s land from its floor on, under its water and its streets, with no step between', () => {
    const map = mapWith('?look=blue');
    showRelief(asMap(map), true, true, wearing('blue').worn);
    const [far, near] = RELIEF_LAYERS.map((id) => map.getLayer(id));
    expect(far.maxzoom).toBe(BASEMAP_FLOOR);
    expect(near.minzoom).toBe(BASEMAP_FLOOR);
    expect(map.at(RELIEF_LAYERS[1])).toBeGreaterThan(map.at('background'));
    expect(map.at(RELIEF_LAYERS[1])).toBeLessThan(map.at('water'));
  });

  it('asks for no tile before he asks for the mountains, and goes when he takes them off', () => {
    const map = mapWith('?look=blue');
    showRelief(asMap(map), false, true, wearing('blue').worn);
    expect(map.sources).toEqual({});
    showRelief(asMap(map), true, true, wearing('blue').worn);
    showRelief(asMap(map), false, true, wearing('blue').worn);
    for (const id of RELIEF_LAYERS) expect(map.getLayer(id).layout).toEqual({ visibility: 'none' });
  });

  it('wears each look: higher is always farther from the land\'s own colour, and the peaks can be told from it', () => {
    for (const name of Object.keys(LOOKS) as LookName[]) {
      const far = heights(name).map((colour) => contrast(colour, LOOKS[name].land));
      expect(far, name).toEqual([...far].sort((a, b) => a - b));
      expect(far.at(-1)!, name).toBeGreaterThan(3);
    }
  });

  it('takes the colours of the next look on the map that runs', () => {
    const map = mapWith('?look=blue');
    showRelief(asMap(map), true, true, wearing('blue').worn);
    showRelief(asMap(map), true, true, wearing('white').worn);
    for (const id of RELIEF_LAYERS) expect(map.getLayer(id).paint!['color-relief-color']).toEqual(reliefColour(wearing('white').worn));
    expect(Object.keys(map.sources)).toEqual([RELIEF_SOURCE]);
  });
});

describe('near enough to see one mountain', () => {
  /** The window in sixteen colours that somebody may name. */
  const OWN = (Object.values(OWN_ROWS) as { light: boolean; globe: OwnRow }[]).map(({ light, globe }) => wearing(light ? 'white' : 'dark', undefined, globe).worn!);
  /** The value of a zoom ramp at one zoom, as the engine reckons it. */
  const at = (ramp: unknown, zoom: number) => { const [, , , from, a, to, b] = ramp as [string, unknown, unknown, number, number, number, number]; return a + (b - a) * Math.min(1, Math.max(0, (zoom - from) / (to - from))); };

  it('light and shade draw its form, over the tint and under the streets; the tint, one dark mass there, is gone', () => {
    const map = mapWith('?look=blue');
    showRelief(asMap(map), true, true, wearing('blue').worn);
    const shade = map.getLayer(SHADE_LAYER), near = map.getLayer(RELIEF_LAYERS[1]);
    expect(shade).toMatchObject({ type: 'hillshade', source: RELIEF_SOURCE, minzoom: NEAR[0], layout: { visibility: 'visible' } });
    expect(map.at(SHADE_LAYER)).toBeGreaterThan(map.at(RELIEF_LAYERS[1]));
    expect(map.at(SHADE_LAYER)).toBeLessThan(map.at('waterway'));
    expect([at(near.paint!['color-relief-opacity'], 5), at(near.paint!['color-relief-opacity'], 10.8)]).toEqual([1, 0]);
    expect(at(shade.paint!['hillshade-exaggeration'], 8)).toBe(0);
    expect(at(shade.paint!['hillshade-exaggeration'], 10.8)).toBeGreaterThan(0.2);
  });

  it('comes and goes with the mountains, on the built-in map too', () => {
    for (const network of [true, false]) {
      const map = mapWith(network ? '?look=blue' : '?look=blue&tiles=local');
      showRelief(asMap(map), true, network, wearing('blue').worn);
      expect(map.getLayer(SHADE_LAYER).layout).toEqual({ visibility: 'visible' });
      showRelief(asMap(map), false, network, wearing('blue').worn);
      expect(map.getLayer(SHADE_LAYER).layout).toEqual({ visibility: 'none' });
    }
  });

  it('in each look the lit side is no darker than the land, and the shaded side can be told from it', () => {
    const bright = (hex: string) => contrast(hex, '#000000');
    for (const worn of [...(Object.keys(LOOKS) as LookName[]).map((name) => wearing(name).worn!), ...OWN]) {
      const { land, name } = worn, { lit, shaded } = slopeColours(worn), which = `${name} ${land}`;
      expect(bright(lit), which).toBeGreaterThanOrEqual(bright(land));
      expect(bright(shaded), which).toBeLessThan(bright(land));
      expect(contrast(lit, shaded), which).toBeGreaterThan(onLight(name) ? 2.5 : 1.5);
    }
  });

  it('a window in a colour of his: the land\'s own colours are drawn as written, not made darker for a light ground a second time', () => {
    for (const own of OWN) {
      const map = mapWith('?look=white');
      dressData(map as never, own);
      showRelief(asMap(map), true, true, own);
      expect(map.getLayer(RELIEF_LAYERS[1]).paint!['color-relief-color']).toEqual(reliefColour(own));
      expect(map.getLayer(SHADE_LAYER).paint!['hillshade-highlight-color']).toBe(slopeColours(own).lit);
    }
  });

  it('takes the colours of the next look on the map that runs', () => {
    const map = mapWith('?look=blue');
    showRelief(asMap(map), true, true, wearing('blue').worn);
    showRelief(asMap(map), true, true, wearing('white').worn);
    expect(map.getLayer(SHADE_LAYER).paint!['hillshade-shadow-color']).toBe(slopeColours(wearing('white').worn).shaded);
  });
});

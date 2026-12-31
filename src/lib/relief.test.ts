import { describe, expect, it } from 'vitest';
import { BASEMAP_FLOOR, basemapStyle } from './basemap';
import { contrast, LOOKS, wearing, type LookName } from './look';
import { RELIEF_LAYERS, RELIEF_SOURCE, reliefColour, showRelief } from './relief';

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

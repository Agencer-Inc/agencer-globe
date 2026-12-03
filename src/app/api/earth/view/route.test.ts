import { describe, it, expect } from 'vitest';
import { readViewState, VIEW_STALE_MS } from './route';
import { LAYER_IDS } from '@/lib/layers-catalog';

/**
 * The door that answers about the SCREEN rather than the world.
 *
 * Read across two logs: the pane had fetched worldnews for Warsaw and drawn it,
 * the operator hid the layer and asked the brain about Warsaw, and nothing in
 * the system could answer "is it already loaded?" — the browser's state existed
 * only in the browser. So a metered call was spent, twenty-five seconds passed,
 * and the globe was reported unreachable while it was busy answering.
 */

const NOW = Date.parse('2026-09-18T12:00:00Z');

describe('readViewState', () => {
  it('keeps the layers it recognises', () => {
    const v = readViewState({ layers: { news_probe: true, flights: false } }, NOW);
    expect(v.layers.news_probe).toBe(true);
    expect(v.layers.flights).toBe(false);
  });

  /* The catalogue is the vocabulary. A pane on an older build must not be able
     to teach this server a layer that no longer exists, or a reader would be
     told about something nothing can draw. */
  it('drops a layer id the catalogue does not have', () => {
    const v = readViewState({ layers: { news_probe: true, gdelt: true, made_up: true } }, NOW);
    expect(v.layers.news_probe).toBe(true);
    expect(v.layers).not.toHaveProperty('gdelt');
    expect(v.layers).not.toHaveProperty('made_up');
  });

  it('records what each parameterised layer was asked about', () => {
    const v = readViewState({
      asked: { news_probe: { place: 'Warsaw', sources: ['worldnews', 'gdelt'] } },
    }, NOW);
    expect(v.asked.news_probe).toEqual({ place: 'Warsaw', sources: ['worldnews', 'gdelt'] });
  });

  /* The whole point: a reader can see that Warsaw is already loaded, from which
     sources, and how many rows it drew — without buying an answer to find out. */
  it('carries the row counts that make "already loaded" answerable', () => {
    const v = readViewState({
      layers: { news_probe: true },
      counts: { news_probe: 25 },
      asked: { news_probe: { place: 'Warsaw', sources: ['worldnews'] } },
    }, NOW);

    expect(v.counts.news_probe).toBe(25);
    expect(v.asked.news_probe?.sources).toEqual(['worldnews']);
  });

  it('refuses a count that is not a real number', () => {
    const v = readViewState({ counts: { news_probe: 'lots', flights: -3, fires: NaN } }, NOW);
    expect(v.counts).not.toHaveProperty('news_probe');
    expect(v.counts).not.toHaveProperty('flights');
    expect(v.counts).not.toHaveProperty('fires');
  });

  /* A camera reported as half a position is not a position. The pane sends null
     rather than a number it does not have, and a partial one is treated the
     same way. */
  it('takes a camera only when it is whole', () => {
    expect(readViewState({ camera: { lat: 52.2, lng: 21.0, zoom: 8 } }, NOW).camera)
      .toEqual({ lat: 52.2, lng: 21.0, zoom: 8 });
    expect(readViewState({ camera: { lat: 52.2, lng: 21.0 } }, NOW).camera).toBeNull();
    expect(readViewState({ camera: null }, NOW).camera).toBeNull();
  });

  it('survives every shape a caller might send', () => {
    for (const bad of [null, undefined, 42, 'text', [], { layers: 'no' }, { asked: 7 }]) {
      const v = readViewState(bad, NOW);
      expect(v.layers, JSON.stringify(bad)).toEqual({});
      expect(v.at).toBe(NOW);
    }
  });

  it('stamps when the pane spoke, which is what makes an age readable', () => {
    expect(readViewState({}, NOW).at).toBe(NOW);
    expect(VIEW_STALE_MS).toBeGreaterThan(0);
  });

  /* The ids come from the catalogue rather than a list typed here, so a layer
     added there is reportable without touching this door. */
  it('reads every id the catalogue defines', () => {
    const all = Object.fromEntries(LAYER_IDS.map(id => [id, true]));
    const v = readViewState({ layers: all }, NOW);
    expect(Object.keys(v.layers).sort()).toEqual([...LAYER_IDS].sort());
  });
});

describe('readViewState — the wide document', () => {
  const body = {
    layers: { day_night: true, news_probe: true, not_a_layer: true },
    counts: { news_probe: 3 },
    asked: { news_probe: { provider: 'gdelt', place: 'Tokyo', sources: ['gdelt'] } },
    layerStatus: { news_probe: { gdelt: { state: 'ok', rows: 3 } } },
    camera: { lat: 35.6, lng: 139.7, zoom: 8, bounds: { west: 139.5, south: 35.5, east: 140, north: 35.8 } },
    chrome: { chromeVisible: false, showScmPanel: true, mobilePanel: null, isFullscreen: false },
    view: { projection: 'globe', basemap: 'dark', theme: 'core', terrainFocus: 0, terrainStatus: 'idle' },
    shapes: { drawn: [{ id: 's1', name: 'box', kind: 'rectangle' }], selected: 's1', drawMode: null },
    selectedFeature: { layer: 'news_probe', id: 'r1', label: 'A headline', lat: 35.6, lng: 139.7 },
    activeCamera: null,
  };

  it('keeps the camera bounds', () => {
    const s = readViewState(body, 1000);
    expect(s.camera?.bounds).toEqual({ west: 139.5, south: 35.5, east: 140, north: 35.8 });
  });

  it('keeps the chrome, view, shapes and selection', () => {
    const s = readViewState(body, 1000);
    expect(s.chrome?.showScmPanel).toBe(true);
    expect(s.view?.basemap).toBe('dark');
    expect(s.shapes?.selected).toBe('s1');
    expect(s.selectedFeature?.id).toBe('r1');
  });

  it('keeps per-source layer status', () => {
    const s = readViewState(body, 1000);
    expect(s.layerStatus?.news_probe).toEqual({ gdelt: { state: 'ok', rows: 3 } });
  });

  it('still drops a layer id that is not in the catalogue', () => {
    const s = readViewState(body, 1000);
    expect(s.layers).not.toHaveProperty('not_a_layer');
    expect(s.layers.news_probe).toBe(true);
  });

  it('reads an absent wide section as null, never as a default', () => {
    const s = readViewState({ layers: { day_night: true } }, 1000);
    expect(s.chrome).toBeNull();
    expect(s.view).toBeNull();
    expect(s.shapes).toBeNull();
    expect(s.selectedFeature).toBeNull();
  });

  /* THE ROW IS NOT RE-VALIDATED HERE, AND THAT IS THE DESIGN. The pane's own
     buildPaneReport decides what a question contains, and it has already grown
     `since`, `country` and `bbox` since this door was written. A second
     whitelist on this side would silently drop the next field it gains — the
     four-field fault this door was widened to fix, one level down. The layer
     ID is still checked, because that one IS a shared contract. */
  it('passes a question row through whole, without re-validating its fields', () => {
    const s = readViewState({
      asked: { news_probe: { place: 123, sources: 'not-an-array', invented: true } },
    }, 1000);
    expect(s.asked.news_probe).toEqual({ place: 123, sources: 'not-an-array', invented: true });
  });
});

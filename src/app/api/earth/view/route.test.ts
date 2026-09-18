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

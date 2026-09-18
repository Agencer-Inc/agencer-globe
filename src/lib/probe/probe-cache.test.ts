import { describe, it, expect, beforeEach } from 'vitest';
import { probeCached, peekProbe, clearProbeCache, probeCacheStats } from './probe-cache';
import type { ProbeItem } from './types';

const NOW = Date.parse('2026-09-17T12:00:00Z');
const TTL = 10 * 60_000;

const item = (id: string): ProbeItem => ({
  id, lat: 50.06, lng: 19.94, label: id, kind: 'news', props: {},
  geoTier: 'native', geoPrecision: 'point', url: null, publisher: null, at: null,
});

beforeEach(clearProbeCache);

describe('probeCached', () => {
  it('calls the fetcher on a miss and serves the result warm afterwards', async () => {
    let calls = 0;
    const fetcher = async () => { calls += 1; return [item('a')]; };

    expect((await probeCached('k', TTL, fetcher, NOW)).items).toHaveLength(1);
    expect((await probeCached('k', TTL, fetcher, NOW + 1000)).items).toHaveLength(1);
    expect(calls).toBe(1);
  });

  /* PIN PROBE-EMPTY: the single rule this file exists for.

     sourceCache.cachedSource requires data.length > 0 for a warm hit and treats
     [] as a failed refresh. Correct for a global feed; catastrophic here, where
     "no news in Krakow in the last hour" is a TRUE answer — and is exactly the
     question somebody testing will ask twenty times in a row. Under the
     sourceCache rule every one of those would spend a call from a free tier. */
  it('PIN PROBE-EMPTY: caches an empty answer and does not re-spend a call for it', async () => {
    let calls = 0;
    const fetcher = async () => { calls += 1; return []; };

    expect((await probeCached('empty', TTL, fetcher, NOW)).items).toEqual([]);
    expect((await probeCached('empty', TTL, fetcher, NOW + 1000)).items).toEqual([]);
    expect((await probeCached('empty', TTL, fetcher, NOW + 2000)).items).toEqual([]);
    expect(calls).toBe(1);
  });

  it('fetches again once the entry has expired', async () => {
    let calls = 0;
    const fetcher = async () => { calls += 1; return [item(`a${calls}`)]; };

    await probeCached('k', TTL, fetcher, NOW);
    await probeCached('k', TTL, fetcher, NOW + TTL + 1);
    expect(calls).toBe(2);
  });

  /* The pane and the brain can ask the same question in the same instant. That
     must cost one call, not two. */
  it('shares one in-flight request between concurrent askers', async () => {
    let calls = 0;
    let release: (v: ProbeItem[]) => void = () => {};
    const fetcher = () => {
      calls += 1;
      return new Promise<ProbeItem[]>(resolve => { release = resolve; });
    };

    const a = probeCached('k', TTL, fetcher, NOW);
    const b = probeCached('k', TTL, fetcher, NOW);
    release([item('x')]);

    expect((await a).items).toHaveLength(1);
    expect((await b).items).toHaveLength(1);
    expect(calls).toBe(1);
  });

  /* An upstream 500 is not an answer. Caching it would hide a broken key
     behind a TTL, and the next ask would be told there is no news. */
  it('does not cache a failure, and lets the next ask retry', async () => {
    let calls = 0;
    const fetcher = async () => {
      calls += 1;
      if (calls === 1) throw new Error('HTTP 500');
      return [item('a')];
    };

    await expect(probeCached('k', TTL, fetcher, NOW)).rejects.toThrow('HTTP 500');
    expect((await probeCached('k', TTL, fetcher, NOW)).items).toHaveLength(1);
    expect(calls).toBe(2);
  });
});

describe('peekProbe', () => {
  it('reads a warm entry without fetching', async () => {
    await probeCached('k', TTL, async () => [item('a')], NOW);
    expect(peekProbe('k', NOW)?.items).toHaveLength(1);
  });

  it('reports nothing for a key that was never filled, or has expired', async () => {
    expect(peekProbe('never', NOW)).toBeUndefined();
    await probeCached('k', TTL, async () => [item('a')], NOW);
    expect(peekProbe('k', NOW + TTL + 1)).toBeUndefined();
  });

  /* An empty answer is a real answer, so peek must see it — otherwise the door
     reports fromCache:false on a hit and the honesty fields lie. */
  it('sees a cached empty answer', async () => {
    await probeCached('empty', TTL, async () => [], NOW);
    expect(peekProbe('empty', NOW)).toBeDefined();
    expect(peekProbe('empty', NOW)?.items).toEqual([]);
  });
});

describe('probeCacheStats', () => {
  it('counts a miss then a hit', async () => {
    await probeCached('k', TTL, async () => [item('a')], NOW);
    await probeCached('k', TTL, async () => [item('a')], NOW);
    const stats = probeCacheStats();
    expect(stats.misses).toBe(1);
    expect(stats.hits).toBe(1);
    expect(stats.entries).toBe(1);
  });
});

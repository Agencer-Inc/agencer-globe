import { describe, it, expect } from 'vitest';
import {
  paramsKey, paramsQuery, parseParams, hasScope, topicToken, bboxToken, sinceBucket,
  EMPTY_PARAMS, type LayerParams,
} from './params';

const NOW = Date.parse('2026-09-17T12:00:00Z');
const params = (over: Partial<LayerParams> = {}): LayerParams => ({ ...EMPTY_PARAMS, ...over });

describe('hasScope', () => {
  /* A parameterised layer switched on with nothing to ask about fetches
     nothing and costs nothing. That is what makes a metered layer safe to
     leave switched on. */
  it('is false until the layer has somewhere to ask about', () => {
    expect(hasScope(EMPTY_PARAMS)).toBe(false);
    expect(hasScope(params({ topic: 'floods' }))).toBe(false);
    expect(hasScope(params({ place: 'paris' }))).toBe(true);
    expect(hasScope(params({ bbox: [1, 2, 3, 4] }))).toBe(true);
  });
});

describe('paramsKey', () => {
  /* PIN PROBE-ONEKEY: the pane's fetch-once guard and the door's cache key are
     computed by the same function, so they agree on when two questions are the
     same question. Two rules would drift, and the drift would show up as a
     paid call that the cache was supposed to have covered. */
  it('PIN PROBE-ONEKEY: reads two spellings of one question as one key', () => {
    expect(paramsKey(params({ place: 'Paris', topic: 'News Flooding' }), NOW))
      .toBe(paramsKey(params({ place: '  paris  ', topic: 'flooding news' }), NOW));
  });

  it('buckets an instant to the hour, so a rolling window is one key', () => {
    const a = paramsKey(params({ place: 'paris', since: '2026-09-17T09:05:00Z' }), NOW);
    const b = paramsKey(params({ place: 'paris', since: '2026-09-17T09:55:00Z' }), NOW);
    expect(a).toBe(b);
  });

  it('rounds a bbox, so panning does not mint a key per pixel', () => {
    const a = paramsKey(params({ bbox: [1.80001, 48.50002, 3, 49.2] }), NOW);
    const b = paramsKey(params({ bbox: [1.8, 48.5, 3, 49.2] }), NOW);
    expect(a).toBe(b);
  });

  it('gives genuinely different questions different keys', () => {
    const keys = [
      paramsKey(params({ place: 'paris' }), NOW),
      paramsKey(params({ place: 'tokyo' }), NOW),
      paramsKey(params({ place: 'paris', topic: 'floods' }), NOW),
      paramsKey(params({ bbox: [1.8, 48.5, 3, 49.2] }), NOW),
      paramsKey(EMPTY_PARAMS, NOW),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('prefers an explicit bbox over a place, so one scope wins', () => {
    const both = paramsKey(params({ place: 'paris', bbox: [1, 2, 3, 4] }), NOW);
    expect(both).toContain('bbox:');
    expect(both).not.toContain('place:');
  });

  it('reads an unparseable since as no since rather than as a new key each call', () => {
    expect(paramsKey(params({ place: 'paris', since: 'not a date' }), NOW))
      .toBe(paramsKey(params({ place: 'paris' }), NOW));
  });
});

describe('paramsQuery and parseParams round-trip', () => {
  it('carries every parameter there and back', () => {
    const original = params({
      place: 'paris', topic: 'flooding', since: '2026-09-17T09:00:00.000Z',
    });
    expect(parseParams(new URLSearchParams(paramsQuery(original)))).toEqual(original);
  });

  it('carries a bbox there and back as four numbers', () => {
    const original = params({ bbox: [1.8, 48.5, 3, 49.2] });
    expect(parseParams(new URLSearchParams(paramsQuery(original)))).toEqual(original);
  });

  it('writes nothing for an empty set of parameters', () => {
    expect(paramsQuery(EMPTY_PARAMS)).toBe('');
    expect(parseParams(new URLSearchParams(''))).toEqual(EMPTY_PARAMS);
  });

  /* A malformed bbox reads as NO bbox, not as a broken one. This function says
     what was sent; the door decides whether it was good, and refuses by name
     with the reason. Two validators would disagree eventually. */
  it('reads a malformed bbox as no bbox and leaves the refusal to the door', () => {
    for (const bad of ['1,2,3', '1,2,3,4,5', 'a,b,c,d', '']) {
      expect(parseParams(new URLSearchParams(`bbox=${bad}`)).bbox, bad).toBeNull();
    }
  });

  it('reads an empty string parameter as absent, not as an empty question', () => {
    const parsed = parseParams(new URLSearchParams('place=&topic=&since='));
    expect(parsed).toEqual(EMPTY_PARAMS);
  });
});

describe('the normalisers the door and the pane share', () => {
  it('sorts and de-duplicates topic words', () => {
    expect(topicToken('news news Krakow')).toBe('krakow news');
  });

  it('formats a bbox to two decimals', () => {
    expect(bboxToken([1.8, 48.5, 3, 49.2])).toBe('1.80,48.50,3.00,49.20');
  });

  it('refuses a future instant, which is not a window', () => {
    expect(sinceBucket('2026-09-18T00:00:00Z', NOW)).toBeNull();
  });
});

/* ── WHICH SOURCE IS PART OF THE QUESTION ──
   Both front ends used to hardcode gdelt, so there was only ever one answer to
   key. Now that the panel can pick, "news in Krakow according to GDELT" and
   "according to worldnews" are two questions with two answers, two costs and
   two geo tiers — and a key that ignored the provider would redraw one of them
   under the other's name. The server's own cache key opens with the provider
   for the same reason; these two must not disagree about when two questions are
   the same question. */
describe('the provider is part of the question', () => {
  const ask = (over: Partial<LayerParams>): LayerParams => ({ ...EMPTY_PARAMS, ...over });

  it('keys two sources for the same place apart', () => {
    const a = paramsKey(ask({ provider: 'gdelt', place: 'krakow' }));
    const b = paramsKey(ask({ provider: 'worldnews', place: 'krakow' }));
    expect(a).not.toBe(b);
  });

  it('still reads one source asked twice as one question', () => {
    expect(paramsKey(ask({ provider: 'gdelt', place: 'Krakow' })))
      .toBe(paramsKey(ask({ provider: 'gdelt', place: 'krakow ' })));
  });

  it('leads with the provider, so the catalogue default is visible in the key', () => {
    expect(paramsKey(ask({ place: 'krakow' })).startsWith('-|')).toBe(true);
    expect(paramsKey(ask({ provider: 'acled', place: 'krakow' })).startsWith('acled|')).toBe(true);
  });

  /* The route takes ?provider= separately: it selects the adapter rather than
     describing the question asked of it, and sending it twice would let the two
     disagree. */
  it('is not smuggled into the query string as well', () => {
    expect(paramsQuery(ask({ provider: 'worldnews', place: 'krakow' })))
      .not.toContain('provider');
  });

  it('survives a round trip through a query string that carries it', () => {
    expect(parseParams(new URLSearchParams('provider=acled&place=krakow')).provider).toBe('acled');
    expect(parseParams(new URLSearchParams('place=krakow')).provider).toBeNull();
  });
});

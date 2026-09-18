import { describe, it, expect } from 'vitest';
import { parseGdelt, requestGdelt, gdeltProvider } from './gdelt';
import { placeRows } from '../geo';
import type { ProbePlan } from '../provider';

/**
 * A body in the shape api/gdelt-events answers with, field for field from
 * GdeltEvent in lib/gdeltEvents.ts. Checked in rather than fetched, so this
 * proves the two halves where adapter bugs actually live — the URL we build and
 * the shape we read — without a network call and without a key.
 */
const BODY = {
  events: [
    {
      id: '1234567890',
      lat: 50.0614,
      lng: 19.9366,
      name: 'Krakow, Malopolskie, Poland',
      country: 'PL',
      event_code: '043',
      root_code: '04',
      quad: 2,
      quad_label: 'Verbal Cooperation',
      goldstein: 1.9,
      tone: -2.34,
      articles: 7,
      sources: 3,
      url: 'https://news.example/story-1',
      date: '2026-09-17T11:15:00Z',
    },
    {
      id: '1234567891',
      lat: 51.5074,
      lng: -0.1278,
      name: 'London, United Kingdom',
      country: 'UK',
      event_code: '190',
      root_code: '19',
      quad: 4,
      quad_label: 'Material Conflict',
      goldstein: -10,
      tone: -6.1,
      articles: 21,
      sources: 12,
      url: 'https://news.example/story-2',
      date: '2026-09-17T11:15:00Z',
    },
  ],
  total: 2,
};

const plan = (): ProbePlan => ({
  provider: gdeltProvider,
  scope: { kind: 'global' },
  bbox: null,
  country: null,
  topic: null,
  since: null,
  limit: 25,
  limitRequested: 25,
  cacheKey: 'probe:gdelt:global:-:-:25',
});

describe('requestGdelt', () => {
  it('asks this app\'s own route, which already owns the ZIP and TSV parsing', () => {
    const { url } = requestGdelt(plan());
    expect(url).toContain('/api/gdelt-events');
    expect(url).toContain(`limit=${gdeltProvider.capability.maxPerCall}`);
  });

  /* GDELT is keyless, so there is nothing that could leak — but the assertion
     stays, because this is the file a future credentialed adapter gets copied
     from and the pin should come with it. */
  it('puts no credential anywhere in the request', () => {
    const request = requestGdelt(plan());
    expect(JSON.stringify(request)).not.toMatch(/api[-_]?key/i);
    expect(gdeltProvider.credentialEnv).toBeNull();
  });
});

describe('parseGdelt', () => {
  it('reads the documented body into rows with real positions', () => {
    const rows = parseGdelt(BODY);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'gdelt-1234567890',
      label: 'Krakow, Malopolskie, Poland',
      kind: 'verbal_cooperation',
      url: 'https://news.example/story-1',
      at: '2026-09-17T11:15:00Z',
      position: { lat: 50.0614, lng: 19.9366 },
    });
    expect(rows[0].props).toMatchObject({ country: 'PL', articles: 7, goldstein: 1.9 });
  });

  /* GDELT names no publisher. Deriving one from the url's domain would be
     inventing it, so the row says null and the popup falls back to the
     catalogue row's source. */
  it('reports no publisher rather than guessing one from the url', () => {
    expect(parseGdelt(BODY)[0].publisher).toBeNull();
  });

  it('reads the quadrant label as a closed-set kind, never free text', () => {
    expect(parseGdelt(BODY).map(r => r.kind)).toEqual(['verbal_cooperation', 'material_conflict']);
  });

  /* An upstream that changes shape should degrade to an empty answer the caller
     can see, not a 502 that looks like the network. */
  it('reads a body it does not recognise as no rows, and never throws', () => {
    for (const bad of [null, undefined, {}, [], 42, 'text', { events: null }, { events: 'x' }]) {
      expect(() => parseGdelt(bad), JSON.stringify(bad)).not.toThrow();
      expect(parseGdelt(bad), JSON.stringify(bad)).toEqual([]);
    }
  });

  it('survives a truncated or partly-null row without losing the good ones', () => {
    const rows = parseGdelt({
      events: [null, 'not a row', { name: 'no id' }, BODY.events[0], {}],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe('gdelt-1234567890');
  });

  /* Coordinates arriving as strings is a real upstream behaviour, and a row
     whose lat is "50.06" must not become a row with no position. */
  it('reads numeric coordinates that arrived as strings', () => {
    const rows = parseGdelt({ events: [{ ...BODY.events[0], lat: '50.0614', lng: '19.9366' }] });
    expect(rows[0].position).toEqual({ lat: 50.0614, lng: 19.9366 });
  });

  /* Only rows with real coordinates claim a position. The rest reach placeRow
     as locationless and are counted there, never dropped silently. */
  it('claims no position for a row whose coordinates are missing or unreadable', () => {
    const rows = parseGdelt({
      events: [
        { ...BODY.events[0], id: 'a', lat: null, lng: null },
        { ...BODY.events[0], id: 'b', lat: 'not a number', lng: 19.9 },
      ],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0].position).toBeUndefined();
    expect(rows[1].position).toBeUndefined();
  });
});

describe('gdelt end to end, through placement', () => {
  it('places every coordinate-bearing row at point precision', () => {
    const { placed, unplaced } = placeRows(parseGdelt(BODY), gdeltProvider);

    expect(placed).toHaveLength(2);
    expect(unplaced).toEqual([]);
    expect(placed[0].geoPrecision).toBe('point');
    expect(placed[0].geoTier).toBe('native');
    expect(placed[0].props.url).toBe('https://news.example/story-1');
  });

  it('accounts for a locationless row rather than dropping it', () => {
    const body = { events: [BODY.events[0], { ...BODY.events[1], lat: null, lng: null }] };
    const { placed, unplaced } = placeRows(parseGdelt(body), gdeltProvider);

    expect(placed).toHaveLength(1);
    expect(unplaced.reduce((n, u) => n + u.count, 0)).toBe(1);
  });
});

describe('the provider row', () => {
  it('is keyless, native and point-precise', () => {
    expect(gdeltProvider.credentialEnv).toBeNull();
    expect(gdeltProvider.geoTier).toBe('native');
    expect(gdeltProvider.precision).toBe('point');
  });

  /* The ceiling is our own runaway guard, not a vendor rule, and the note has
     to say so — a number presented as a publisher's limit that is really ours
     is the kind of thing somebody later takes as measured. */
  it('says in words that its ceiling is ours, not the publisher\'s', () => {
    expect(gdeltProvider.quota.note).toContain('unmetered');
    expect(gdeltProvider.quota.note).toContain('our own runaway guard');
  });

  /* One GDELT window is 15 minutes: a shorter TTL re-fetches the same rows, a
     much longer one sits on a window after it has rolled. */
  it('caches for one GDELT window', () => {
    expect(gdeltProvider.ttlMs).toBe(15 * 60_000);
    expect(gdeltProvider.timeoutMs).toBeLessThan(gdeltProvider.ttlMs);
  });
});

/**
 * Fixture tests for the credentialed adapters.
 *
 * NO NETWORK, NO KEYS. Each body below is in the shape the vendor's own docs
 * publish, and the two halves where adapter bugs actually live — the URL we
 * build and the shape we read — are both provable from it. That is the whole
 * reason request() and parse() are pure: proving an adapter must not cost a
 * call from an allowance of ten a day.
 */

import { describe, it, expect } from 'vitest';
import { requestWorldNews, parseWorldNews, worldNewsProvider, RADIUS_KM } from './worldnews';
import { requestSerper, parseSerper, serperProvider } from './serper';
import { requestAcled, parseAcled, acledProvider, acledPrecision } from './acled';
import { placeRows } from '../geo';
import type { ProbePlan, ProbeProvider } from '../provider';

const plan = (provider: ProbeProvider, over: Partial<ProbePlan> = {}): ProbePlan => ({
  provider,
  scope: { kind: 'global' },
  bbox: null,
  country: null,
  topic: null,
  since: null,
  limit: 25,
  limitRequested: 25,
  cacheKey: 'k',
  ...over,
});

const KRAKOW_BOX: [number, number, number, number] = [19.7, 49.9, 20.2, 50.2];

describe('worldnewsapi', () => {
  /* The vendor's documented article fields, complete. Note what is NOT here:
     no coordinates and no publisher name. That absence is the reason this
     provider is `scoped`. */
  const BODY = {
    offset: 0,
    number: 2,
    available: 240,
    news: [
      {
        id: 123456,
        title: 'Flooding closes roads across the region',
        text: 'Full article text...',
        summary: 'Roads closed.',
        url: 'https://news.example/flooding',
        image: 'https://news.example/i.jpg',
        video: '',
        publish_date: '2026-09-17 10:15:00',
        authors: ['A Reporter'],
        category: 'environment',
        language: 'en',
        source_country: 'gb',
        sentiment: -0.42,
      },
      {
        id: 123457,
        title: 'Second story',
        url: 'https://news.example/second',
        publish_date: '2026-09-17 09:00:00',
        source_country: 'pl',
        category: 'politics',
      },
    ],
  };

  it('sends the key in the header, not on the query string', () => {
    const req = requestWorldNews(plan(worldNewsProvider), 'SECRET');
    expect(req.headers['x-api-key']).toBe('SECRET');
    expect(req.url).not.toContain('SECRET');
    expect(req.url).not.toContain('api-key');
  });

  it('builds the documented location filter from the centre of the box', () => {
    const req = requestWorldNews(plan(worldNewsProvider, { bbox: KRAKOW_BOX }), 'k');
    const filter = new URL(req.url).searchParams.get('location-filter');
    // Centre of the box, then the radius, in the documented order.
    expect(filter).toBe(`50.05,19.95,${RADIUS_KM}`);
  });

  /* A box midpoint arrives from floating point as 19.950000000000003. Sent
     raw it is noise in a URL whose radius is 100 km, and two arithmetically
     identical boxes would produce different strings. */
  it('trims float noise out of the coordinates it sends', () => {
    const req = requestWorldNews(plan(worldNewsProvider, { bbox: [0.1, 0.1, 0.2, 0.2] }), 'k');
    const filter = new URL(req.url).searchParams.get('location-filter') ?? '';
    expect(filter).not.toMatch(/\d{6,}/);
  });

  /* The vendor wants "YYYY-MM-DD HH:MM:SS", not ISO-8601 with a T and a Z.
     Sending the wrong format is a wasted call that returns nothing useful. */
  it('reformats the date the way the vendor documents', () => {
    const req = requestWorldNews(plan(worldNewsProvider, { since: '2026-09-17T09:00:00.000Z' }), 'k');
    expect(new URL(req.url).searchParams.get('earliest-publish-date')).toBe('2026-09-17 09:00:00');
  });

  it('reads the documented body into rows', () => {
    const rows = parseWorldNews(BODY);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      id: 'worldnews-123456',
      label: 'Flooding closes roads across the region',
      kind: 'environment',
      url: 'https://news.example/flooding',
      at: '2026-09-17 10:15:00',
    });
  });

  /* PIN WORLDNEWS-NOGEO: the upstream publishes no coordinates, so no row may
     claim one. A row that quietly grew a position would put every story at the
     query point and reproduce the api/news failure. */
  it('PIN WORLDNEWS-NOGEO: claims no location on any row', () => {
    for (const row of parseWorldNews(BODY)) {
      expect(row.position).toBeUndefined();
      expect(row.placeName).toBeUndefined();
      expect(row.regionCode).toBeUndefined();
    }
  });

  /* source_country is where the PUBLISHER is. A Reuters piece about Krakow is
     stamped gb, so using it as the story's location moves stories to the wrong
     country with a straight face. */
  it('keeps the publisher country as a property, never as a location', () => {
    const rows = parseWorldNews(BODY);
    expect(rows[0].props.publisherCountry).toBe('gb');
    expect(rows[0].regionCode).toBeUndefined();
  });

  it('reports no publisher, because the upstream has no such field', () => {
    expect(parseWorldNews(BODY)[0].publisher).toBeNull();
  });

  /* The whole answer becomes ONE marker for the area, with every story keeping
     its own link inside it. */
  it('aggregates into a single area marker when placed', () => {
    const anchor = { lat: 50.05, lng: 19.95, label: 'krakow' };
    const { placed } = placeRows(parseWorldNews(BODY), worldNewsProvider, anchor);

    expect(placed).toHaveLength(1);
    expect(placed[0].geoPrecision).toBe('scope');
    expect((placed[0].props.stories as unknown[])).toHaveLength(2);
  });

  it('reads an unrecognised body as no rows, and never throws', () => {
    for (const bad of [null, undefined, {}, [], 42, { news: null }]) {
      expect(() => parseWorldNews(bad), JSON.stringify(bad)).not.toThrow();
      expect(parseWorldNews(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('serper places', () => {
  const BODY = {
    searchParameters: { q: 'museums', type: 'places' },
    places: [
      {
        position: 1,
        title: 'National Museum',
        address: 'al. 3 Maja 1, Krakow',
        latitude: 50.0586,
        longitude: 19.9236,
        category: 'Museum',
        website: 'https://mnk.example',
        cid: '123',
        rating: 4.6,
        ratingCount: 2100,
      },
      { position: 2, title: 'No coordinates here', category: 'Museum' },
    ],
  };

  it('sends the key in the documented header', () => {
    const req = requestSerper(plan(serperProvider, { topic: 'museums' }), 'SECRET');
    expect(req.headers['X-API-KEY']).toBe('SECRET');
    expect(req.url).not.toContain('SECRET');
  });

  /* A POST with a JSON body is the only form the vendor documents. Serper
     publishes no GET variant and no public API reference, so guessing that a
     query string works would spend a credit to find out it does not. */
  it('posts a JSON body, because no GET form is documented', () => {
    const req = requestSerper(plan(serperProvider, { topic: 'museums' }), 'k');
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://google.serper.dev/places');
    expect(req.body).toMatchObject({ q: 'museums' });
    expect(serperProvider.capability.needsTopic).toBe(true);
  });

  /* `location` is not documented anywhere reachable; `ll` is what Serper's own
     Places example shows, in the form "@lat,lng,zoom". */
  it('sends the geography as the documented ll field, not as location', () => {
    const req = requestSerper(plan(serperProvider, { topic: 'museums', bbox: KRAKOW_BOX }), 'k');
    const body = req.body as Record<string, unknown>;
    expect(body.ll).toBe('@50.05,19.95,12z');
    expect(body.location).toBeUndefined();
  });

  it('sends no geography at all when the question named none', () => {
    const body = requestSerper(plan(serperProvider, { topic: 'museums' }), 'k').body as Record<string, unknown>;
    expect(body.ll).toBeUndefined();
  });

  it('reads coordinates straight off each result', () => {
    const rows = parseSerper(BODY);
    expect(rows[0]).toMatchObject({
      label: 'National Museum',
      url: 'https://mnk.example',
      position: { lat: 50.0586, lng: 19.9236 },
    });
  });

  it('keeps a result with no coordinates but claims no position for it', () => {
    const rows = parseSerper(BODY);
    expect(rows).toHaveLength(2);
    expect(rows[1].position).toBeUndefined();
  });

  /* A place has no publication time. Stamping it with now() would make every
     result look brand new. */
  it('reports no time for a place', () => {
    expect(parseSerper(BODY)[0].at).toBeNull();
  });

  it('places located results at point precision', () => {
    const { placed, unplaced } = placeRows(parseSerper(BODY), serperProvider);
    expect(placed).toHaveLength(1);
    expect(placed[0].geoPrecision).toBe('point');
    expect(unplaced.reduce((n, u) => n + u.count, 0)).toBe(1);
  });

  it('reads an unrecognised body as no rows', () => {
    for (const bad of [null, {}, { places: 'x' }, 42]) {
      expect(parseSerper(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('acled', () => {
  const BODY = {
    status: 200,
    success: true,
    data: [
      {
        event_id_cnty: 'POL1234',
        event_date: '2026-09-16',
        event_type: 'Protests',
        sub_event_type: 'Peaceful protest',
        latitude: '50.0614',
        longitude: '19.9366',
        geo_precision: '1',
        location: 'Krakow',
        country: 'Poland',
        admin1: 'Malopolskie',
        source: 'Local media',
        source_scale: 'Subnational',
        fatalities: '0',
        notes: 'A demonstration took place.',
      },
      {
        event_id_cnty: 'POL1235',
        event_date: '2026-09-16',
        event_type: 'Riots',
        sub_event_type: 'Mob violence',
        latitude: '52.2297',
        longitude: '21.0122',
        geo_precision: '3',
        location: 'Warsaw',
        country: 'Poland',
        source: 'Reuters',
        fatalities: '1',
      },
    ],
  };

  it('sends the access token as a bearer, not a legacy key parameter', () => {
    const req = requestAcled(plan(acledProvider), 'TOKEN');
    expect(req.headers.Authorization).toBe('Bearer TOKEN');
    expect(req.url).not.toContain('key=');
    expect(req.url).not.toContain('email=');
    expect(req.url).not.toContain('TOKEN');
  });

  it('asks for json and scopes by country when a place was named', () => {
    const req = requestAcled(plan(acledProvider, { scope: { kind: 'place', place: 'poland' } }), 'k');
    const p = new URL(req.url).searchParams;
    expect(p.get('_format')).toBe('json');
    expect(p.get('country')).toBe('poland');
  });

  /* PIN ACLED-PATH: the base is https://acleddata.com/api/ and the endpoint is
     appended to it. This built /acled/read, missing the /api segment, and would
     have 404'd on the first real call with a perfectly good token — a fault
     that reads as an authentication problem and sends somebody off to check
     their credentials. It survived because the tests either side of this one
     assert the query and the header and never once looked at the path. */
  it('PIN ACLED-PATH: asks /api/acled/read, the documented base URL', () => {
    const url = new URL(requestAcled(plan(acledProvider), 'k').url);
    expect(url.pathname).toBe('/api/acled/read');
    expect(url.host).toBe('acleddata.com');
  });

  /* ACLED's docs type these as decimals, but the legacy API serialised every
     JSON value as a string. A row whose latitude is "50.06" must not become a
     row with no position. */
  it('reads coordinates that arrived as strings', () => {
    expect(parseAcled(BODY)[0].position).toEqual({ lat: 50.0614, lng: 19.9366 });
  });

  /* PIN ACLED-PRECISION: this is the only source on the list that grades its
     own coordinates, and throwing that away to stamp every row `point` would
     discard the one publisher that tells us when not to trust it. */
  it('PIN ACLED-PRECISION: carries the publisher\'s own grading onto the row', () => {
    const rows = parseAcled(BODY);
    expect(rows[0].precision).toBe('point');    // geo_precision 1, exact
    expect(rows[1].precision).toBe('region');   // geo_precision 3, regional capital

    const { placed } = placeRows(rows, acledProvider);
    expect(placed[0].geoPrecision).toBe('point');
    expect(placed[1].geoPrecision).toBe('region');
  });

  it('reads an unknown grade as the most cautious, never as exact', () => {
    expect(acledPrecision('9')).toBe('region');
    expect(acledPrecision(undefined)).toBe('region');
    expect(acledPrecision('2')).toBe('locality');
  });

  /* ACLED names its sources in prose, not as links. Building a search URL and
     calling it the source would be a fabricated citation. */
  it('reports no click-through url, and the source as the publisher', () => {
    const rows = parseAcled(BODY);
    expect(rows[0].url).toBeNull();
    expect(rows[0].publisher).toBe('Local media');
  });

  it('builds a readable label from the event and its location', () => {
    expect(parseAcled(BODY)[0].label).toBe('Peaceful protest — Krakow');
  });

  it('reads an unrecognised body as no rows', () => {
    for (const bad of [null, {}, { data: 'x' }, [], 42]) {
      expect(parseAcled(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('every credentialed adapter', () => {
  const credentialed = [worldNewsProvider, serperProvider, acledProvider];

  /* PIN ADAPTER-LEAK: these files get written by copying each other, and a copy
     that keeps the previous vendor's host sends THIS vendor's key to THAT
     vendor. The registry pins host uniqueness; this pins that the key reaches
     the host by header and never rides the URL into a log. */
  it('PIN ADAPTER-LEAK: never puts the credential in the url', () => {
    for (const provider of credentialed) {
      const req = provider.request(plan(provider, { topic: 'x' }), 'SUPERSECRETVALUE');
      expect(req.url, provider.id).not.toContain('SUPERSECRETVALUE');
      expect(JSON.stringify(req.headers), provider.id).toContain('SUPERSECRETVALUE');
    }
  });

  it('only ever reaches its own declared host', () => {
    for (const provider of credentialed) {
      const req = provider.request(plan(provider, { topic: 'x' }), 'k');
      expect(new URL(req.url).host, provider.id).toBe(provider.host);
    }
  });

  /* Ten a day while this is being tested, so an accidental loop cannot eat an
     allowance before anyone has seen the feature work once. */
  it('ships a conservative ceiling with the vendor quoted in words', () => {
    for (const provider of credentialed) {
      expect(provider.quota.perDay, provider.id).toBeLessThanOrEqual(10);
      expect(provider.quota.note.length, provider.id).toBeGreaterThan(40);
    }
  });
});

/**
 * Fixture tests for the three country-scoped adapters.
 *
 * These three share a shape and a constraint: no bounding-box filter exists
 * upstream, so they are scoped by COUNTRY, and nothing in any response says
 * where a story is. Their answers therefore draw as one marker for the country
 * asked about. Each also has at least one detail — a header name, a trailing
 * underscore, a page cap — that would cost a wasted call to discover, and each
 * of those has a pin.
 */

import { describe, it, expect } from 'vitest';
import {
  requestNewsdata, parseNewsdata, newsdataProvider, FREE_PAGE_SIZE as NEWSDATA_PAGE,
} from './newsdata';
import { requestCurrents, parseCurrents, currentsProvider } from './currents';
import { requestNewscatcher, parseNewscatcher, newscatcherProvider } from './newscatcher';
import { placeRows } from '../geo';
import type { ProbePlan, ProbeProvider } from '../provider';
import type { RawProbeRow } from '../types';

const PL = { kind: 'country' as const, country: 'PL' };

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

describe('newsdata.io', () => {
  const BODY = {
    status: 'success',
    totalResults: 2,
    nextPage: 'abc',
    results: [
      {
        article_id: 'a1',
        title: 'Council approves the plan',
        link: 'https://news.example/a1',
        description: 'A description.',
        pubDate: '2026-09-17 10:00:00',
        source_name: 'Gazeta',
        country: ['poland'],
        category: ['politics'],
        language: 'polish',
        ai_region: ['Krakow, Malopolskie, Poland'],
      },
      { article_id: 'a2', title: 'Second', link: 'https://news.example/a2', pubDate: '2026-09-17 09:00:00' },
    ],
  };

  it('sends the key in the header and the country in lower case', () => {
    const req = requestNewsdata(plan(newsdataProvider, { scope: PL, country: 'PL' }), 'SECRET');
    expect(req.headers['X-ACCESS-KEY']).toBe('SECRET');
    expect(req.url).not.toContain('SECRET');
    expect(new URL(req.url).searchParams.get('country')).toBe('pl');
  });

  /* The free plan caps `size` at 10, and asking for more is an error rather
     than a silent trim. */
  it('never asks for more than the free page size', () => {
    const req = requestNewsdata(plan(newsdataProvider, { limit: 50 }), 'k');
    expect(new URL(req.url).searchParams.get('size')).toBe(String(NEWSDATA_PAGE));
  });

  /* /1/latest does not accept from_date — that is the archive endpoint, a
     different product tier — so the capability is not declared and the planner
     refuses `since` before a call is spent finding out. */
  it('does not declare a from-date it cannot serve', () => {
    expect(newsdataProvider.capability.since).toBe(false);
  });

  it('reads link as the url, because this upstream has no url field', () => {
    const rows = parseNewsdata(BODY);
    expect(rows[0].url).toBe('https://news.example/a1');
    expect(rows[0].publisher).toBe('Gazeta');
  });

  /* PIN NEWSDATA-NOGEO: `country` is the PUBLISHER's country, and `ai_region`
     is free text that would need geocoding. Neither may place a row. */
  it('PIN NEWSDATA-NOGEO: places nothing, and keeps ai_region as data only', () => {
    for (const row of parseNewsdata(BODY)) {
      expect(row.position).toBeUndefined();
      expect(row.regionCode).toBeUndefined();
      expect(row.placeName).toBeUndefined();
    }
    expect(parseNewsdata(BODY)[0].props.aiRegion).toBe('Krakow, Malopolskie, Poland');
    expect(parseNewsdata(BODY)[0].props.publisherCountry).toBe('poland');
  });

  it('reads an unrecognised body as no rows', () => {
    for (const bad of [null, {}, { results: 'x' }, 42]) {
      expect(parseNewsdata(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('currentsapi', () => {
  const BODY = {
    status: 'ok',
    news: [{
      id: 'c1',
      title: 'Flood warning issued',
      description: 'Rivers rising.',
      url: 'https://news.example/c1',
      author: 'news.example',
      language: 'en',
      category: ['weather'],
      published: '2026-09-17 14:22:08 +0000',
    }],
  };

  it('sends a bearer token and keywords, not a bare apikey parameter', () => {
    const req = requestCurrents(
      plan(currentsProvider, { topic: 'flood', scope: PL, country: 'PL' }), 'SECRET',
    );
    expect(req.headers.Authorization).toBe('Bearer SECRET');
    expect(req.url).not.toContain('SECRET');
    expect(new URL(req.url).searchParams.get('keywords')).toBe('flood');
  });

  it('reads the documented body', () => {
    expect(parseCurrents(BODY)[0]).toMatchObject({
      label: 'Flood warning issued',
      url: 'https://news.example/c1',
      at: '2026-09-17 14:22:08 +0000',
    });
  });

  /* No masthead field exists. `author` is a domain in the vendor's own sample,
     and turning "news.example" into a publisher name would invent an
     attribution — the same call worldnews.ts makes. */
  it('reports no publisher, and names the author field for what it is', () => {
    const row = parseCurrents(BODY)[0];
    expect(row.publisher).toBeNull();
    expect(row.props.authorField).toBe('news.example');
  });

  it('places nothing: these articles carry no geography at all', () => {
    for (const row of parseCurrents(BODY)) {
      expect(row.position).toBeUndefined();
      expect(row.regionCode).toBeUndefined();
    }
  });

  it('reads an unrecognised body as no rows', () => {
    for (const bad of [null, {}, { news: 'x' }, 42]) {
      expect(parseCurrents(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('newscatcher v3', () => {
  const BODY = {
    status: 'ok',
    total_hits: 1,
    articles: [{
      id: 'n1',
      title: 'Rail strike enters second day',
      link: 'https://news.example/n1',
      published_date: '2026-09-17 08:00:00',
      name_source: 'Rzeczpospolita',
      domain_url: 'rp.pl',
      country: 'PL',
      language: 'pl',
      is_opinion: false,
      rank: 4210,
    }],
  };

  /* PIN NEWSCATCHER-AUTH: the header is x-api-token. Not x-api-key, which every
     other keyed adapter here uses, and not Authorization. Copying a neighbour
     would get this wrong and cost a call to find out. */
  it('PIN NEWSCATCHER-AUTH: uses x-api-token, not x-api-key or Authorization', () => {
    const req = requestNewscatcher(plan(newscatcherProvider, { topic: 'strike' }), 'SECRET');
    expect(req.headers['x-api-token']).toBe('SECRET');
    expect(req.headers['x-api-key']).toBeUndefined();
    expect(req.headers.Authorization).toBeUndefined();
    expect(req.url).not.toContain('SECRET');
  });

  /* PIN NEWSCATCHER-FROM: the date parameters carry a trailing underscore.
     `from` silently filters nothing. */
  it('PIN NEWSCATCHER-FROM: the date parameter has a trailing underscore', () => {
    const req = requestNewscatcher(
      plan(newscatcherProvider, { topic: 'strike', since: '2026-09-17T09:00:00.000Z' }), 'k',
    );
    const p = new URL(req.url).searchParams;
    expect(p.get('from_')).toBe('2026-09-17T09:00:00.000Z');
    expect(p.get('from')).toBeNull();
  });

  it('sends countries, plural, for a country scope', () => {
    const req = requestNewscatcher(
      plan(newscatcherProvider, { topic: 'x', scope: PL, country: 'PL' }), 'k',
    );
    expect(new URL(req.url).searchParams.get('countries')).toBe('PL');
  });

  it('names the publisher, which the other two country-scoped sources cannot', () => {
    expect(parseNewscatcher(BODY)[0].publisher).toBe('Rzeczpospolita');
  });

  it('places nothing, and names the country field as the publisher\'s', () => {
    const row = parseNewscatcher(BODY)[0];
    expect(row.position).toBeUndefined();
    expect(row.regionCode).toBeUndefined();
    expect(row.props.publisherCountry).toBe('PL');
  });

  /* `q` is mandatory upstream. Refusing here costs nothing; letting it through
     costs a credit to be told the same thing. */
  it('requires a topic, so a topicless call never leaves this process', () => {
    expect(newscatcherProvider.capability.needsTopic).toBe(true);
  });

  it('reads an unrecognised body as no rows', () => {
    for (const bad of [null, {}, { articles: 'x' }, 42]) {
      expect(parseNewscatcher(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

describe('all three together', () => {
  /* They anchor at the country's marker point, at `scope` precision — never at
     a street, and never at [0,0]. */
  it('aggregates each into one marker for the country', () => {
    const anchor = { lat: 52, lng: 19.5, label: 'PL' };
    const cases: [ProbeProvider, RawProbeRow[]][] = [
      [newsdataProvider, parseNewsdata({ results: [{ article_id: 'a', title: 'T', link: 'https://x.example/a' }] })],
      [currentsProvider, parseCurrents({ news: [{ id: 'c', title: 'T', url: 'https://x.example/c' }] })],
      [newscatcherProvider, parseNewscatcher({ articles: [{ id: 'n', title: 'T', link: 'https://x.example/n' }] })],
    ];

    for (const [provider, rows] of cases) {
      expect(rows, provider.id).toHaveLength(1);
      const { placed } = placeRows(rows, provider, anchor);
      expect(placed, provider.id).toHaveLength(1);
      expect(placed[0].geoPrecision, provider.id).toBe('scope');
      expect(placed[0].lat, provider.id).toBe(52);
    }
  });

  /* None of them takes a box, so all three declare country and none declares
     bbox. A capability flipped by accident is a named failure here. */
  it('declares country and not bbox, every one of them', () => {
    for (const p of [newsdataProvider, currentsProvider, newscatcherProvider]) {
      expect(p.capability.bbox, p.id).toBe(false);
      expect(p.capability.country, p.id).toBe(true);
      expect(p.geoTier, p.id).toBe('scoped');
      expect(p.precision, p.id).toBe('scope');
    }
  });

  it('never puts a credential in the url', () => {
    for (const p of [newsdataProvider, currentsProvider, newscatcherProvider]) {
      const req = p.request(plan(p, { topic: 'x', scope: PL, country: 'PL' }), 'SUPERSECRETVALUE');
      expect(req.url, p.id).not.toContain('SUPERSECRETVALUE');
      expect(JSON.stringify(req.headers), p.id).toContain('SUPERSECRETVALUE');
    }
  });
});

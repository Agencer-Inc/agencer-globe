import { describe, it, expect } from 'vitest';
import { requestEventRegistry, parseEventRegistry, pickLang, eventRegistryProvider } from './eventregistry';
import { placeRows } from '../geo';
import type { ProbePlan } from '../provider';

/**
 * Event Registry is the only KEYED source here that states a position per row.
 *
 * The other four paid feeds are `scoped`: they filter by a place and hand back
 * articles with no location, so the only honest mark is one aggregate standing
 * for the question. This one clusters articles into events, and an event
 * carries the publisher's own lat/long — a fact about the thing that happened,
 * not a restatement of what was asked. These tests hold that line: a row that
 * does not carry a position must not acquire one.
 */

const plan = (over: Partial<ProbePlan> = {}): ProbePlan => ({
  provider: eventRegistryProvider,
  scope: { kind: 'global' },
  bbox: null,
  country: null,
  topic: null,
  since: null,
  limit: 25,
  cacheKey: 'test',
  ...over,
} as ProbePlan);

/** Shaped as the vendor's documented examples show it, including the nesting
 *  that a shallow read misses and the multilingual fields it returns. */
const BODY = {
  events: {
    results: [
      {
        uri: 'eng-1234567',
        title: { eng: 'Flooding displaces thousands', deu: 'Hochwasser' },
        summary: { eng: 'Heavy rain overwhelmed defences.' },
        eventDate: '2026-09-17',
        location: { lat: 50.0614, long: 19.9366, label: { eng: 'Krakow' }, country: { label: { eng: 'Poland' } } },
        totalArticleCount: 42,
        sentiment: -0.4,
      },
      {
        uri: 'eng-7654321',
        title: { deu: 'Nur auf Deutsch' },
        eventDate: '2026-09-16',
        location: { lat: 52.52, long: 13.405, label: { eng: 'Berlin' } },
        totalArticleCount: 7,
      },
    ],
  },
};

describe('eventregistry request', () => {
  it('asks the EVENTS endpoint, not the articles one', () => {
    const req = requestEventRegistry(plan(), 'KEY');
    expect(req.url).toBe('https://eventregistry.org/api/v1/event/getEvents');
    expect(req.method).toBe('POST');
  });

  /* The key is a body parameter for this vendor. In the URL it would be printed
     into every access log and every error report that quotes the request. */
  it('sends the key in the body and never in the url', () => {
    const req = requestEventRegistry(plan(), 'SECRET');
    expect(req.url).not.toContain('SECRET');
    expect((req.body as Record<string, unknown>).apiKey).toBe('SECRET');
  });

  /* Without these the vendor may answer with events carrying no location, which
     is the entire reason this adapter was written. */
  it('asks for the location it exists to read', () => {
    const body = requestEventRegistry(plan(), 'k').body as Record<string, unknown>;
    expect(body.eventsIncludeEventLocation).toBe(true);
    expect(body.includeLocationGeoLocation).toBe(true);
  });

  /* One call covers the whole world and runLookup narrows it to the caller's
     box afterwards, so asking for plan.limit would empty a small box before the
     filter ever saw it. Same reasoning as gdelt. */
  it('asks for the vendor maximum rather than the caller limit', () => {
    const body = requestEventRegistry(plan({ limit: 3 }), 'k').body as Record<string, unknown>;
    expect(body.eventsCount).toBe(eventRegistryProvider.capability.maxPerCall);
  });

  it('passes a topic and a from-date when the caller gave them', () => {
    const body = requestEventRegistry(
      plan({ topic: 'flooding', since: '2026-09-10T00:00:00.000Z' }), 'k',
    ).body as Record<string, unknown>;
    expect(body.keyword).toBe('flooding');
    expect(body.dateStart).toBe('2026-09-10');
  });

  it('omits what was not asked for rather than sending empty filters', () => {
    const body = requestEventRegistry(plan(), 'k').body as Record<string, unknown>;
    expect(body.keyword).toBeUndefined();
    expect(body.dateStart).toBeUndefined();
  });
});

describe('eventregistry parse', () => {
  it('reads the position the vendor states, long as lng', () => {
    const rows = parseEventRegistry(BODY);
    expect(rows).toHaveLength(2);
    expect(rows[0].position).toEqual({ lat: 50.0614, lng: 19.9366 });
  });

  it('prefers English and keeps a row that has no English at all', () => {
    const rows = parseEventRegistry(BODY);
    expect(rows[0].label).toBe('Flooding displaces thousands');
    // A title in German is still a title; dropping the row over a preference
    // would lose an event that genuinely happened.
    expect(rows[1].label).toBe('Nur auf Deutsch');
  });

  it('links to the event page, which shows the cluster', () => {
    expect(parseEventRegistry(BODY)[0].url).toBe('https://eventregistry.org/event/eng-1234567');
  });

  /* An event is a cluster of publishers. Naming one of them as THE publisher
     would misattribute the other forty-one. */
  it('attributes the aggregator rather than picking one publisher', () => {
    expect(parseEventRegistry(BODY)[0].publisher).toBe('Event Registry');
  });

  it('carries the counts and the summary through as props', () => {
    const props = parseEventRegistry(BODY)[0].props as Record<string, unknown>;
    expect(props.articleCount).toBe(42);
    expect(props.summary).toBe('Heavy rain overwhelmed defences.');
    expect(props.locationLabel).toBe('Krakow');
  });

  /* The page is nested inside the action the vendor answered. A shallow read
     finds nothing and reports no news, which is indistinguishable from quiet. */
  it('reads the nested page rather than the top level', () => {
    expect(parseEventRegistry({ results: [{ uri: 'x' }] })).toEqual([]);
  });

  it('survives every shape that is not the one documented', () => {
    for (const bad of [null, undefined, 42, 'text', {}, { events: null }, { events: { results: 'no' } }]) {
      expect(parseEventRegistry(bad), JSON.stringify(bad)).toEqual([]);
    }
  });

  it('drops a row with no uri rather than inventing an id', () => {
    expect(parseEventRegistry({ events: { results: [{ title: { eng: 'no uri' } }] } })).toEqual([]);
  });

  /* THE LINE THIS ADAPTER EXISTS TO HOLD. An event the vendor could not place
     must stay unplaced: counted, reported, and never given the coordinates of
     whatever was asked about. */
  it('leaves a positionless event unplaced rather than anchoring it', () => {
    const rows = parseEventRegistry({
      events: { results: [{ uri: 'eng-9', title: { eng: 'Somewhere' }, location: null }] },
    });
    expect(rows[0].position).toBeUndefined();

    const { placed, unplaced } = placeRows(rows, eventRegistryProvider);
    expect(placed).toHaveLength(0);
    expect(unplaced).toHaveLength(1);
  });

  it('rejects a location whose numbers are not numbers', () => {
    const rows = parseEventRegistry({
      events: { results: [{ uri: 'eng-9', location: { lat: 'north', long: 'east' } }] },
    });
    expect(rows[0].position).toBeUndefined();
  });
});

describe('pickLang', () => {
  it('takes a bare string as given', () => {
    expect(pickLang('plain')).toBe('plain');
  });

  it('prefers English when several languages are offered', () => {
    expect(pickLang({ deu: 'Hochwasser', eng: 'Flooding' })).toBe('Flooding');
  });

  it('falls back to whatever single language is there', () => {
    expect(pickLang({ deu: 'Hochwasser' })).toBe('Hochwasser');
  });

  it('reads nothing usable as null', () => {
    for (const bad of [null, undefined, {}, { eng: '   ' }, 42]) {
      expect(pickLang(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('what the provider claims', () => {
  /* An event's location is the place it is CODED to — a town, a capital, a
     country's centroid — and the vendor does not grade which it gave. Claiming
     `point` would dress a coded centroid as a surveyed fix. */
  it('claims locality, not point', () => {
    expect(eventRegistryProvider.precision).toBe('locality');
    expect(eventRegistryProvider.geoTier).toBe('native');
  });

  /* Refused by name rather than answered globally under a country's label: the
     upstream filter that would do it needs a location URI this repo cannot yet
     produce correctly. */
  it('does not claim a country filter it cannot express', () => {
    expect(eventRegistryProvider.capability.country).toBe(false);
  });

  it('reaches one host, and it is the vendor', () => {
    expect(eventRegistryProvider.host).toBe('eventregistry.org');
    expect(new URL(requestEventRegistry(plan(), 'k').url).host).toBe(eventRegistryProvider.host);
  });
});

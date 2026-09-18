import { describe, it, expect } from 'vitest';
import { placeRow, placeRows, countryPoint, cappedPrecision, bboxCentre } from './geo';
import type { ProbeProvider } from './provider';
import type { GeoPrecision, GeoTier, RawProbeRow } from './types';

const provider = (over: { geoTier?: GeoTier; precision?: GeoPrecision } = {}): ProbeProvider => ({
  id: 'fake_news',
  catalogId: 'power_plants',
  credentialEnv: 'FAKE_KEY',
  host: 'fake.example',
  capability: { bbox: true, country: true, query: true, needsTopic: false, since: true, maxPerCall: 100 },
  geoTier: over.geoTier ?? 'native',
  precision: over.precision ?? 'point',
  quota: { perDay: 50, note: 'Free tier, as the vendor states it.' },
  timeoutMs: 8_000,
  ttlMs: 600_000,
  request: () => ({ url: 'https://fake.example/', headers: {} }),
  parse: () => [],
});

const row = (over: Partial<RawProbeRow> = {}): RawProbeRow => ({
  id: 'r1', label: 'A headline', kind: 'news',
  url: 'https://news.example/1', publisher: 'Reuters', at: '2026-09-17T10:00:00Z',
  props: {},
  ...over,
});

describe('countryPoint', () => {
  it('reuses the catalogue of eyeballed centroids for marker placement', () => {
    expect(countryPoint('PL')).toEqual({ lat: 52, lng: 19.5 });
    expect(countryPoint('pl')).toEqual({ lat: 52, lng: 19.5 });
  });

  /* An admin-1 code we have no geometry for is worth its country and no more.
     Saying so beats refusing the row outright. */
  it('falls back from an admin-1 code to its country', () => {
    expect(countryPoint('US-TX')).toEqual(countryPoint('US'));
  });

  it('refuses a code it has no point for, rather than guessing one', () => {
    for (const bad of ['ZZ', 'XYZ', '', 'P', null, 42, undefined]) {
      expect(countryPoint(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('cappedPrecision', () => {
  /* A vendor that geocodes to a city and reports the city hall's coordinates is
     reporting precision it does not have. The provider row is the considered
     judgment about that, and a single record cannot override it. */
  it('never lets a row claim better precision than its provider declares', () => {
    expect(cappedPrecision('point', 'region')).toBe('region');
    expect(cappedPrecision('point', 'country')).toBe('country');
    expect(cappedPrecision('country', 'point')).toBe('country');
    expect(cappedPrecision('point', 'point')).toBe('point');
  });
});

describe('placeRow', () => {
  it('places a row that carries real coordinates, at point precision', () => {
    const out = placeRow(row({ position: { lat: 50.06, lng: 19.94 } }), provider());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.item.lat).toBe(50.06);
    expect(out.item.geoPrecision).toBe('point');
  });

  /* PIN GEO-PRECISION: the rule the whole directory exists for. api/news drops
     every story mentioning a keyword onto one dot and draws it exactly like a
     surveyed coordinate. A country-joined row must be able to say it is one. */
  it('PIN GEO-PRECISION: a region row is country precision, never point', () => {
    const out = placeRow(row({ regionCode: 'PL' }), provider());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.item.geoPrecision).toBe('country');
    expect(out.item.props.geoPrecision).toBe('country');
  });

  it('leaves an unknown region code unplaced rather than defaulting it', () => {
    const out = placeRow(row({ regionCode: 'ZZ' }), provider());
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('ZZ');
  });

  /* Geocoding a place name is a network call per row against an index whose
     usage policy is written for interactive lookups, and it is the one step
     that can silently turn "Springfield" into one of forty. Until that step
     exists as something a caller opts into, such a row is honestly unplaced. */
  it('leaves a place-name-only row unplaced, and says why', () => {
    const out = placeRow(row({ placeName: 'Krakow, Poland' }), provider());
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('geocode');
  });

  it('leaves a row with no location at all unplaced', () => {
    const out = placeRow(row(), provider());
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.reason).toContain('no location');
  });

  it('refuses coordinates that are not on the globe', () => {
    for (const position of [
      { lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 0 },
    ]) {
      expect(placeRow(row({ position }), provider()).ok, JSON.stringify(position)).toBe(false);
    }
  });

  it('carries the click-through url and publisher onto the feature properties', () => {
    const out = placeRow(row({ position: { lat: 1, lng: 2 } }), provider());
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.item.props.url).toBe('https://news.example/1');
    expect(out.item.props.publisher).toBe('Reuters');
    expect(out.item.props.provider).toBe('fake_news');
  });
});

describe('placeRows', () => {
  /* PIN GEO-ACCOUNTED: a door that quietly returns eight rows when the upstream
     sent forty makes the world look empty, and the caller cannot tell that from
     there being no news. Every row is either placed or counted. */
  it('PIN GEO-ACCOUNTED: placed plus unplaced always equals what came in', () => {
    const rows = [
      row({ id: '1', position: { lat: 1, lng: 2 } }),
      row({ id: '2', regionCode: 'PL' }),
      row({ id: '3', regionCode: 'ZZ' }),
      row({ id: '4', placeName: 'Somewhere' }),
      row({ id: '5' }),
      row({ id: '6' }),
    ];

    const { placed, unplaced } = placeRows(rows, provider());
    const dropped = unplaced.reduce((sum, u) => sum + u.count, 0);

    expect(placed).toHaveLength(2);
    expect(dropped).toBe(4);
    expect(placed.length + dropped).toBe(rows.length);
  });

  it('groups the unplaced by reason, so the count is actionable', () => {
    const rows = [row({ id: '1' }), row({ id: '2' }), row({ id: '3', placeName: 'X' })];
    const { unplaced } = placeRows(rows, provider());

    const noLocation = unplaced.find(u => u.reason.includes('no location'));
    expect(noLocation?.count).toBe(2);
    expect(unplaced.find(u => u.reason.includes('geocode'))?.count).toBe(1);
  });

  it('reports nothing unplaced when every row placed', () => {
    const { unplaced } = placeRows([row({ position: { lat: 1, lng: 2 } })], provider());
    expect(unplaced).toEqual([]);
  });
});

describe('a scoped provider, which cannot place any row', () => {
  const scoped = () => provider({ geoTier: 'scoped', precision: 'scope' });
  const anchor = { lat: 50.06, lng: 19.94, label: 'krakow' };
  const stories = [
    row({ id: '1', label: 'First story', url: 'https://a.example/1' }),
    row({ id: '2', label: 'Second story', url: 'https://b.example/2' }),
    row({ id: '3', label: 'Third story', url: null }),
  ];

  /* PIN GEO-SCOPED: worldnewsapi filters BY an area and publishes no location
     per story. Twelve features at identical coordinates draw as one pin whose
     popup shows whichever sorted first, silently hiding eleven — the api/news
     failure with a different source behind it. One marker for the area is the
     only honest rendering. */
  it('PIN GEO-SCOPED: yields ONE marker for the area, not a stack of pins', () => {
    const { placed, unplaced } = placeRows(stories, scoped(), anchor);

    expect(placed).toHaveLength(1);
    expect(unplaced).toEqual([]);
    expect(placed[0].lat).toBe(50.06);
    expect(placed[0].geoPrecision).toBe('scope');
    expect(placed[0].label).toContain('3 stories');
    expect(placed[0].label).toContain('krakow');
  });

  /* The click-through the whole feature exists for. The pin is per area; the
     link stays per story. */
  it('keeps every story its own link inside the aggregate row', () => {
    const { placed } = placeRows(stories, scoped(), anchor);
    const list = placed[0].props.stories as { title: string; url: string | null }[];

    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ title: 'First story', url: 'https://a.example/1' });
    expect(list[2].url).toBeNull();
  });

  it('says on the row itself what the marker is and is not', () => {
    const { placed } = placeRows(stories, scoped(), anchor);
    expect(String(placed[0].props.note)).toContain('does not publish a location per story');
  });

  /* A global scoped query is a list, not a place. Dropping it on [0,0] would
     put news in the Gulf of Guinea. */
  it('reports the rows unplaced when there is no area to anchor them to', () => {
    const { placed, unplaced } = placeRows(stories, scoped(), null);

    expect(placed).toEqual([]);
    expect(unplaced).toEqual([{ count: 3, reason: expect.stringContaining('no place to anchor') }]);
  });

  it('yields nothing at all when the provider found nothing', () => {
    expect(placeRows([], scoped(), anchor)).toEqual({ placed: [], unplaced: [] });
  });

  it('carries the newest story time onto the marker', () => {
    const dated = [
      row({ id: '1', at: '2026-09-17T08:00:00Z' }),
      row({ id: '2', at: '2026-09-17T11:00:00Z' }),
      row({ id: '3', at: null }),
    ];
    expect(placeRows(dated, scoped(), anchor).placed[0].at).toBe('2026-09-17T11:00:00Z');
  });
});

describe('bboxCentre', () => {
  it('finds the middle of an ordinary box', () => {
    expect(bboxCentre([1.8, 48.5, 3.0, 49.2])).toEqual({ lat: 48.85, lng: 2.4 });
  });

  /* A box that wraps the antimeridian has west > east, and the naive mean lands
     on the opposite side of the planet. */
  it('does not put a Pacific box in Africa', () => {
    const centre = bboxCentre([170, -10, -170, 10]);
    expect(centre.lat).toBe(0);
    expect(Math.abs(centre.lng)).toBeGreaterThan(170);
  });
});

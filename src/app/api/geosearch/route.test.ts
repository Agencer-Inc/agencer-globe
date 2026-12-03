import { describe, it, expect, beforeEach, vi } from 'vitest';
import { classifyKind, normalizePhoton, normalizeNominatim, mergeResults, GET, type GeoResult } from './route';

/** The two upstreams, stubbed. Hoisted because vi.mock is lifted above the
 *  imports and the factory below closes over this. */
const httpJsonMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/httpJson', () => ({ httpJson: httpJsonMock, OSIRIS_UA: 'test' }));

/**
 * Both upstreams report a real bounding box for administrative features, and
 * both were being read for their centre point and thrown away. The earth
 * server's place table stores a BOX, not a dot, because "flights over Paris"
 * needs an area — so the box is the whole reason a country or a region can be
 * resolved at all.
 *
 * Each provider states its corners in its OWN order, and neither is the GeoJSON
 * one. Getting a swap wrong produces a box that is wrong but entirely
 * plausible — the failure this repo refuses — so both are pinned, by hand,
 * against a real place whose extent can be checked on a map.
 */
describe('the bounding box both providers already send', () => {
  it('reorders Photon extent [west, north, east, south] into [west, south, east, north]', () => {
    const luxembourg = {
      geometry: { coordinates: [6.1296, 49.8153] as [number, number] },
      properties: {
        name: 'Luxembourg', country: 'Luxembourg',
        osm_key: 'place', osm_value: 'country',
        extent: [5.7345, 50.1827, 6.5306, 49.4479],
      },
    };
    const got = normalizePhoton(luxembourg);

    expect(got?.bbox).toEqual([5.7345, 49.4479, 6.5306, 50.1827]);
    expect(got?.bboxSource).toBe('upstream');
    // south below north, west below east: the invariant a swap breaks.
    expect(got!.bbox![1]).toBeLessThan(got!.bbox![3]);
    expect(got!.bbox![0]).toBeLessThan(got!.bbox![2]);
  });

  it('reorders Nominatim boundingbox [south, north, west, east], parsing its strings', () => {
    const poland = {
      display_name: 'Polska', name: 'Polska', lat: '52.215', lon: '19.134',
      class: 'boundary', type: 'administrative',
      boundingbox: ['49.0020460', '54.8357841', '14.1229290', '24.1458933'],
    };
    const got = normalizeNominatim(poland);

    expect(got?.bbox).toEqual([14.122929, 49.002046, 24.1458933, 54.8357841]);
    expect(got?.bboxSource).toBe('upstream');
  });

  it('leaves the box absent when the provider sent none, rather than inventing one', () => {
    const noExtent = {
      geometry: { coordinates: [2.2945, 48.8584] as [number, number] },
      properties: { name: 'Eiffel Tower', osm_key: 'man_made', osm_value: 'tower' },
    };
    expect(normalizePhoton(noExtent)?.bbox).toBeUndefined();
    expect(normalizePhoton(noExtent)?.bboxSource).toBeUndefined();
  });

  it('drops a malformed box rather than passing a half-read one through', () => {
    const shortExtent = {
      geometry: { coordinates: [6.1296, 49.8153] as [number, number] },
      properties: { name: 'X', osm_key: 'place', extent: [1, 2, 3] },
    };
    expect(normalizePhoton(shortExtent)?.bbox).toBeUndefined();

    const badNumbers = {
      display_name: 'X', name: 'X', lat: '1', lon: '1',
      boundingbox: ['not', 'a', 'number', 'here'],
    };
    expect(normalizeNominatim(badNumbers)?.bbox).toBeUndefined();
  });
});

describe('classifyKind', () => {
  it('separates the kinds the UI gives distinct icons', () => {
    expect(classifyKind('place', 'country')).toBe('country');
    expect(classifyKind('place', 'state')).toBe('region');
    expect(classifyKind('place', 'city')).toBe('city');
    expect(classifyKind('highway', 'residential')).toBe('street');
    expect(classifyKind('building', 'yes')).toBe('address');
    expect(classifyKind('tourism', 'attraction')).toBe('poi');
    expect(classifyKind('man_made', 'tower')).toBe('poi');
  });

  it('falls back to a generic place', () => {
    expect(classifyKind(undefined, undefined)).toBe('place');
    expect(classifyKind('something_odd', 'x')).toBe('place');
  });
});

describe('normalizePhoton', () => {
  const eiffel = {
    geometry: { coordinates: [2.2945, 48.8584] as [number, number] },
    properties: {
      name: 'Eiffel Tower', street: 'Avenue Anatole France', housenumber: '5',
      city: 'Paris', state: 'Île-de-France', country: 'France',
      osm_key: 'man_made', osm_value: 'tower',
    },
  };

  it('maps a POI, putting the street into the context line', () => {
    expect(normalizePhoton(eiffel)).toEqual({
      name: 'Eiffel Tower',
      context: 'Avenue Anatole France 5, Paris, Île-de-France',
      lat: 48.8584,
      lng: 2.2945,
      kind: 'poi',
      source: 'photon',
    });
  });

  it('uses the street as the name when a feature has none', () => {
    const addr = {
      geometry: { coordinates: [13.3777, 52.5163] as [number, number] },
      properties: { street: 'Pariser Platz', housenumber: '1', city: 'Berlin', osm_key: 'building' },
    };
    expect(normalizePhoton(addr)?.name).toBe('Pariser Platz 1');
  });

  it('rejects features without usable geometry', () => {
    expect(normalizePhoton({ properties: { name: 'X' } })).toBeNull();
    expect(normalizePhoton({ geometry: { coordinates: [2.29] as unknown as [number, number] }, properties: {} })).toBeNull();
  });
});

describe('normalizeNominatim', () => {
  it('splits display_name into a name and a context line', () => {
    const r = normalizeNominatim({
      display_name: 'Brandenburger Tor, 1, Pariser Platz, Mitte, Berlin, Germany',
      lat: '52.5163', lon: '13.3777', class: 'tourism', type: 'attraction',
    })!;
    expect(r.name).toBe('Brandenburger Tor');
    expect(r.context).toBe('1, Pariser Platz, Mitte');
    expect(r.kind).toBe('poi');
    expect(r.source).toBe('nominatim');
  });

  it('rejects rows without coordinates', () => {
    expect(normalizeNominatim({ display_name: 'X' })).toBeNull();
  });
});

describe('mergeResults', () => {
  const hit = (name: string, lat: number, lng: number, source: 'photon' | 'nominatim' = 'photon'): GeoResult =>
    ({ name, context: '', lat, lng, kind: 'poi', source });

  it('keeps the primary provider first', () => {
    const merged = mergeResults([hit('A', 1, 1)], [hit('B', 2, 2, 'nominatim')]);
    expect(merged.map((r) => r.name)).toEqual(['A', 'B']);
  });

  it('drops a duplicate that both providers returned', () => {
    // same name, ~50 m apart — one place, two indexes
    const merged = mergeResults([hit('Eiffel Tower', 48.8584, 2.2945)],
      [hit('eiffel tower', 48.85845, 2.29455, 'nominatim')]);
    expect(merged).toHaveLength(1);
    expect(merged[0].source).toBe('photon');
  });

  it('keeps same-named places that are genuinely far apart', () => {
    // Paris, France vs Paris, Texas
    const merged = mergeResults([hit('Paris', 48.8566, 2.3522)],
      [hit('Paris', 33.6609, -95.5555, 'nominatim')]);
    expect(merged).toHaveLength(2);
  });

  // "Lisbon" (Dec 3 ride, G1): Nominatim returns the city and the district
  // around it, both named "Lisbon", both "Portugal", both a boundary. Downstream
  // they read as two places alike enough to ask about, and the globe stopped to
  // ask "which Lisbon?". They are one place at two administrative levels.
  it('keeps one of the same place at two levels: same name, same context, one box holding the other', () => {
    const city: GeoResult = {
      name: 'Lisbon', context: 'Portugal', lat: 38.708, lng: -9.137, kind: 'region',
      source: 'nominatim', score: 0.76, bbox: [-9.23, 38.69, -9.086, 38.797], bboxSource: 'upstream',
    };
    const district: GeoResult = {
      name: 'Lisbon', context: 'Portugal', lat: 38.995, lng: -9.144, kind: 'region',
      source: 'nominatim', score: 0.56, bbox: [-9.5, 38.673, -8.782, 39.318], bboxSource: 'upstream',
    };
    const iowa: GeoResult = {
      name: 'Lisbon', context: 'Iowa, United States', lat: 41.921, lng: -91.385, kind: 'city',
      source: 'photon', bbox: [-91.405, 41.903, -91.376, 41.932], bboxSource: 'upstream',
    };
    const merged = mergeResults([iowa], [city, district]);
    expect(merged.map((r) => `${r.name}|${r.context}|${r.score ?? ''}`)).toEqual([
      'Lisbon|Portugal|0.76',
      'Lisbon|Iowa, United States|',
    ]);
  });

  it('keeps two levels whose context differs: New York the state and New York the city', () => {
    const state: GeoResult = {
      name: 'New York', context: 'United States', lat: 43.15, lng: -75.84, kind: 'region',
      source: 'nominatim', score: 0.9, bbox: [-79.76, 40.47, -71.78, 45.02], bboxSource: 'upstream',
    };
    const city: GeoResult = {
      name: 'New York', context: 'New York, United States', lat: 40.71, lng: -74.0, kind: 'city',
      source: 'nominatim', score: 0.8, bbox: [-74.26, 40.47, -73.7, 40.92], bboxSource: 'upstream',
    };
    expect(mergeResults([], [state, city])).toHaveLength(2);
  });

  // "heathrow": Photon ranks the Florida town first, Nominatim scores the
  // London airport 0.606 against the town's 0.352.
  it('promotes a globally prominent hit above the primary ordering', () => {
    const florida = hit('Heathrow', 28.76, -81.37);
    const airport: GeoResult = {
      name: 'London Heathrow Airport', context: 'London', lat: 51.47, lng: -0.454,
      kind: 'poi', source: 'nominatim', score: 0.606,
    };
    expect(mergeResults([florida], [airport])[0].name).toBe('London Heathrow Airport');
  });

  it('leaves ordering alone when nothing clears the prominence bar', () => {
    const a = hit('A', 1, 1);
    const weak: GeoResult = { name: 'B', context: '', lat: 2, lng: 2, kind: 'poi', source: 'nominatim', score: 0.31 };
    expect(mergeResults([a], [weak]).map((r) => r.name)).toEqual(['A', 'B']);
  });

  it('respects the result limit', () => {
    const many = Array.from({ length: 12 }, (_, i) => hit(`P${i}`, i, i));
    expect(mergeResults(many, [], 8)).toHaveLength(8);
  });
});

/**
 * ── AND THE DISTINCTION THE DOOR ITSELF EXISTS TO KEEP ──
 *
 * THE FAULT THIS WAS CUT FOR, measured on the rig: Photon and Nominatim each ran
 * under an 8-second bound inside a Promise.all, and `optional()` turned either
 * one failing into an empty array. Both slow — the ordinary condition of two
 * free community services — produced `[]` with HTTP 200.
 *
 * Downstream that is indistinguishable from "there is no such place", so the
 * earth door reported no candidates and the brain told the operator "Nothing on
 * earth matched New York." A false statement about the world, produced by a
 * network timeout. globe_control resolved that same name at 6964 ms while
 * globe_lookup failed at 8015 ms: not two behaviours, one coin-flip on latency.
 *
 * So an empty list is now only ever allowed to mean "asked, and there is none".
 */

/** Distinct per test: the answer cache is a process singleton and deliberately
 *  survives between them, the way it survives an HMR reload in dev. */
let uniqueN = 0;
const uniqueQuery = (label: string) => `${label}-${++uniqueN}`;

const call = async (q: string) => {
  const res = await GET(new Request(`http://localhost:3000/api/geosearch?q=${encodeURIComponent(q)}`));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

const photonHit = {
  features: [{
    geometry: { coordinates: [19.94, 50.06] },
    properties: { name: 'Krakow', country: 'Poland', osm_key: 'place', osm_value: 'city' },
  }],
};
const nominatimHit = [{
  display_name: 'Krakow, Poland', name: 'Krakow',
  lat: '50.06', lon: '19.94', class: 'place', type: 'city', importance: 0.7,
}];

/** Photon leads the Promise.all, so the URL identifies which one is answering. */
const answerWith = (photon: unknown, nominatim: unknown) => {
  httpJsonMock.mockImplementation((url: string) => {
    const v = url.includes('photon') ? photon : nominatim;
    return v instanceof Error ? Promise.reject(v) : Promise.resolve(v);
  });
};

beforeEach(() => {
  httpJsonMock.mockReset();
});

describe('a timeout is not an empty world', () => {
  it('answers 504 when NEITHER index replied', async () => {
    answerWith(new Error('Upstream timed out'), new Error('Upstream timed out'));

    const { status, body } = await call(uniqueQuery('New York City'));

    expect(status, 'a timeout was reported as a successful empty answer').toBe(504);
    expect(body.error).toBe('geocoder_unavailable');
    expect(body.results).toEqual([]);
  });

  /* The detail names both failures, because "the geocoder is down" and
     "Nominatim is rate-limiting us again" are different mornings. */
  it('names what each upstream did', async () => {
    answerWith(new Error('Upstream timed out'), new Error('HTTP 429'));

    const { body } = await call(uniqueQuery('somewhere'));

    expect(String(body.detail)).toContain('photon');
    expect(String(body.detail)).toContain('timed out');
    expect(String(body.detail)).toContain('nominatim');
    expect(String(body.detail)).toContain('429');
  });

  it('still answers when only the supplement fell over', async () => {
    answerWith(photonHit, new Error('Upstream timed out'));

    const { status, body } = await call(uniqueQuery('Krakow'));

    expect(status).toBe(200);
    expect((body.results as unknown[]).length).toBeGreaterThan(0);
  });

  it('still answers when only the leader fell over', async () => {
    answerWith(new Error('Upstream timed out'), nominatimHit);

    const { status, body } = await call(uniqueQuery('Krakow'));

    expect(status).toBe(200);
    expect((body.results as unknown[]).length).toBeGreaterThan(0);
  });

  /* The one case where an empty list is the truth: both indexes answered, and
     neither has ever heard of it. */
  it('answers 200 with nothing when both replied and neither knew it', async () => {
    answerWith({ features: [] }, []);

    const { status, body } = await call(uniqueQuery('qqzzxx not a place'));

    expect(status).toBe(200);
    expect(body.results).toEqual([]);
    expect(body.error).toBeUndefined();
  });
});

describe('what the door remembers', () => {
  /* lib/sourceCache refuses to serve an entry with no rows — right for a camera
     index, where empty means the fetch went wrong, and exactly wrong here, where
     it means the world has no such place. Under that rule every miss re-paid the
     full upstream cost, which is how one typo came to cost 8 s every time it was
     repeated. */
  it('remembers a confirmed nothing instead of re-asking for it', async () => {
    answerWith({ features: [] }, []);
    const q = uniqueQuery('nowhere at all');

    await call(q);
    const afterFirst = httpJsonMock.mock.calls.length;
    await call(q);

    expect(httpJsonMock.mock.calls.length, 'the empty answer was not cached').toBe(afterFirst);
  });

  it('never remembers a failure', async () => {
    const q = uniqueQuery('flaky');

    answerWith(new Error('Upstream timed out'), new Error('Upstream timed out'));
    expect((await call(q)).status).toBe(504);

    // The outage passes; the very next ask must reach the upstreams again.
    answerWith(photonHit, nominatimHit);
    const { status, body } = await call(q);

    expect(status).toBe(200);
    expect((body.results as unknown[]).length).toBeGreaterThan(0);
  });

  /* A merge missing half its sources is a usable reply but not an authoritative
     "this place does not exist", and caching it would pin a partial outage in
     place for ten minutes. */
  it('does not remember a half-answer', async () => {
    const q = uniqueQuery('partial');

    answerWith(photonHit, new Error('HTTP 429'));
    await call(q);
    const afterPartial = httpJsonMock.mock.calls.length;

    await call(q);
    expect(httpJsonMock.mock.calls.length, 'a partial answer was cached').toBeGreaterThan(afterPartial);
  });
});


/**
 * A second box, for the CAMERA (Dec 3 ride: Portugal framed the Azores,
 * France the planet). `bbox` stays the whole legal shape, because searching an
 * area ("earthquakes in Portugal") must keep the far parts. `frameBbox` is the
 * part worth LOOKING at (lib/frame-box.ts), read from a coarse outline Nominatim
 * sends on request. The outline itself never leaves this route.
 */
describe('frameBbox: the box a camera frames', () => {
  const sq = (w: number, s: number, side: number) => [[
    [w, s], [w + side, s], [w + side, s + side], [w, s + side], [w, s],
  ]];
  const portugal = {
    display_name: 'Portugal', name: 'Portugal', lat: '39', lon: '-7',
    class: 'boundary', type: 'administrative', importance: 0.87,
    boundingbox: ['37', '41', '-28', '-5'],
    geojson: { type: 'MultiPolygon', coordinates: [sq(-9, 37, 4), sq(-28, 37.5, 1)] },
  };

  it('frames the mainland while bbox keeps the whole country', () => {
    const got = normalizeNominatim(portugal);
    expect(got?.bbox).toEqual([-28, 37, -5, 41]);
    expect(got?.frameBbox).toEqual([-9, 37, -5, 41]);
  });

  it('adds no frameBbox when Nominatim sent no shape', () => {
    const { geojson: _none, ...noShape } = portugal;
    expect(normalizeNominatim(noShape)?.frameBbox).toBeUndefined();
  });

  it('asks Nominatim for a coarse outline and answers with the box, not the outline', async () => {
    answerWith({ features: [] }, [portugal]);
    const { body } = await call(uniqueQuery('Portugal'));

    const nominatimUrl = String(httpJsonMock.mock.calls.map((c) => c[0]).find((u) => !String(u).includes('photon')));
    expect(nominatimUrl).toContain('polygon_geojson=1');
    expect(nominatimUrl).toMatch(/polygon_threshold=0\.\d+/);

    const [first] = body.results as Array<Record<string, unknown>>;
    expect(first.frameBbox).toEqual([-9, 37, -5, 41]);
    expect(first).not.toHaveProperty('geojson');
  });
});

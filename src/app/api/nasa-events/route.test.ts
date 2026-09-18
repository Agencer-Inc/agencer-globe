import { describe, it, expect } from 'vitest';
import { latestPoint, mapEvents } from './route';

/**
 * EONET's shape, and the two ways reading it carelessly puts a pin in the wrong
 * place: taking the FIRST position of a track instead of the last, and reducing
 * a polygon footprint to one of its vertices.
 */

/** A storm, reported three times as it moved. */
const TRACK = {
  id: 'EONET_6789',
  title: 'Tropical Storm Example',
  link: 'https://eonet.gsfc.nasa.gov/api/v3/events/EONET_6789',
  categories: [{ id: 'severeStorms', title: 'Severe Storms' }],
  sources: [{ id: 'NOAA_NHC', url: 'https://www.nhc.noaa.gov/example' }],
  geometry: [
    { date: '2026-09-14T00:00:00Z', type: 'Point', coordinates: [-60, 15] },
    { date: '2026-09-15T00:00:00Z', type: 'Point', coordinates: [-65, 18] },
    { date: '2026-09-16T00:00:00Z', type: 'Point', coordinates: [-70, 21], magnitudeValue: 65, magnitudeUnit: 'kts' },
  ],
};

describe('latestPoint', () => {
  /* A storm reports a new position every few hours and KEEPS the old ones.
     Drawing geometry[0] puts a live hurricane where it was three days ago. */
  it('takes where the event is now, not where it started', () => {
    expect(latestPoint(TRACK.geometry)).toEqual({
      lat: 21, lng: -70, at: '2026-09-16T00:00:00Z', magnitude: '65 kts',
    });
  });

  /* EONET states coordinates as [lng, lat] — GeoJSON order. Swapping them is
     the failure that produces a plausible pin in the wrong hemisphere. */
  it('reads GeoJSON order, longitude first', () => {
    const p = latestPoint([{ type: 'Point', coordinates: [19.94, 50.06] }]);
    expect(p).toMatchObject({ lat: 50.06, lng: 19.94 });
  });

  /* Some fires are published as a footprint. A polygon's first vertex is a
     corner of an area, not the location of the event. */
  it('skips a polygon rather than taking one of its vertices', () => {
    expect(latestPoint([{ type: 'Polygon', coordinates: [[[1, 2], [3, 4], [5, 6]]] }])).toBeNull();
  });

  it('falls back to the last POINT when the newest entry is a polygon', () => {
    expect(latestPoint([
      { type: 'Point', coordinates: [10, 20], date: '2026-09-01T00:00:00Z' },
      { type: 'Polygon', coordinates: [[[1, 2]]] },
    ])).toMatchObject({ lat: 20, lng: 10 });
  });

  it('rejects coordinates that are not on the globe', () => {
    for (const bad of [[0, 91], [181, 0], ['a', 'b'], [NaN, 0], [1]]) {
      expect(latestPoint([{ type: 'Point', coordinates: bad }]), JSON.stringify(bad)).toBeNull();
    }
  });

  it('reads anything that is not a geometry list as no position', () => {
    for (const bad of [null, undefined, 'x', 42, {}, []]) {
      expect(latestPoint(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('omits a magnitude the publisher did not state', () => {
    expect(latestPoint([{ type: 'Point', coordinates: [1, 2] }])?.magnitude).toBeNull();
  });
});

describe('mapEvents', () => {
  const body = { events: [TRACK] };

  it('carries the title, the category and the publisher’s coordinate', () => {
    const [row] = mapEvents(body);
    expect(row).toMatchObject({
      id: 'eonet-EONET_6789',
      title: 'Tropical Storm Example',
      category: 'Severe Storms',
      lat: 21,
      lng: -70,
      source: 'NOAA_NHC',
      magnitude: '65 kts',
    });
  });

  it('links to the event page, which is the stable address', () => {
    expect(mapEvents(body)[0].url).toBe('https://eonet.gsfc.nasa.gov/api/v3/events/EONET_6789');
  });

  it('falls back to the citing source when the event has no page', () => {
    expect(mapEvents({ events: [{ ...TRACK, link: undefined }] })[0].url)
      .toBe('https://www.nhc.noaa.gov/example');
  });

  /* These URLs come from third-party incident systems, so only http(s)
     survives — the same rule the popup renderer applies. */
  it('drops a link that is not http(s)', () => {
    const rows = mapEvents({ events: [{ ...TRACK, link: 'javascript:alert(1)', sources: [] }] });
    expect(rows[0].url).toBeNull();
  });

  /* An event with no point is not placed ANYWHERE. Dropping it is right;
     inventing a centroid for it would be the fault the geo tiers exist to
     prevent. */
  it('drops an event it cannot place rather than guessing one', () => {
    expect(mapEvents({ events: [{ ...TRACK, geometry: [{ type: 'Polygon', coordinates: [[[1, 2]]] }] }] }))
      .toEqual([]);
  });

  it('drops an event with no id rather than minting one', () => {
    expect(mapEvents({ events: [{ ...TRACK, id: undefined }] })).toEqual([]);
  });

  it('names an uncategorised event rather than leaving it blank', () => {
    expect(mapEvents({ events: [{ ...TRACK, categories: [] }] })[0].category).toBe('Event');
  });

  it('survives every shape that is not the one documented', () => {
    for (const bad of [null, undefined, 42, 'text', {}, { events: null }, { events: 'no' }]) {
      expect(mapEvents(bad), JSON.stringify(bad)).toEqual([]);
    }
  });
});

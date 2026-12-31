// WHAT STANDS IN VIEW: a layer that is on with nothing of it in view is told as 0, and a layer that is not known is not told at all.
import { describe, expect, it } from 'vitest';
import { aimAt, boxAt, EACH_PLANE_FROM, inViewNow, rowsInView, UNDER_WAY_MS, type CameraOrder } from './in-view';

const SIZE = { width: 1000, height: 800 };
const PARIS: CameraOrder = { ts: 1_000, bbox: [2.22, 48.81, 2.47, 48.9], padding: 40, maxZoom: 12 };
const QUAKES = [{ lat: 38.3, lng: 142.4 }, { lat: -17.8, lng: -178.6 }, { lat: 37.1, lng: 37.0 }];
const camera = { lat: 37.8, lng: -122.4, zoom: 9, bounds: { west: -123, south: 37.4, east: -121.8, north: 38.2 } };
const now = (over: Partial<Parameters<typeof inViewNow>[0]> = {}) =>
  inViewNow({ active: { earthquakes: true }, data: { earthquakes: QUAKES }, camerasAreIn: false, order: null, camera, size: SIZE, now: 1_400, ...over });

describe('what stands in view', () => {
  it('"Show me earthquakes over Paris.": none, and it is told while the camera is still on its way', () => {
    const at = now({ order: PARIS });
    expect(at?.rows).toEqual({ earthquakes: 0 });
    expect(at?.lat).toBeCloseTo(48.855, 2);
    expect(at?.lng).toBeCloseTo(2.345, 3);
    expect(at?.zoom).toBeGreaterThan(9);
  });
  it('one that stands there is counted, and one far away is not', () => {
    expect(now({ order: { ts: 1_000, bbox: [25.6, 35.8, 44.8, 42.1], padding: 40, maxZoom: 12 } })?.rows).toEqual({ earthquakes: 1 });
  });
  it('when the flight is over, the map says itself where it stands', () => {
    const later = now({ order: PARIS, now: 1_000 + UNDER_WAY_MS });
    expect([later?.lat, later?.lng, later?.zoom]).toEqual([37.8, -122.4, 9]);
    expect(now({ order: PARIS, now: 1_000 + UNDER_WAY_MS, data: { earthquakes: [{ lat: 37.7, lng: -122.2 }] } })?.rows).toEqual({ earthquakes: 1 });
  });
  it('an order with no zoom keeps the one that stands', () => {
    expect(now({ order: { ts: 1_000, lat: 35.7, lng: 139.7 } })?.zoom).toBe(9);
  });
  it('the whole earth: each row counts, on the far side, too', () => {
    expect(now({ camera: { ...camera, zoom: 1.8 } })?.rows).toEqual({ earthquakes: 3 });
  });
  it('nothing is said before the map has settled once', () => {
    expect(now({ camera: null })).toBeNull();
  });
});

describe('where the nearest one stands, of a layer with nothing in view', () => {
  // Value: protects=who speaks for the globe can go to the nearest quake and say how far it is; fails_when=an empty map stays the whole answer; why_new=typed test of Dec 31 2026, "Show me earthquakes over Paris."; seam=inViewNow, nearest
  it('"Show me earthquakes over Paris.": the nearest one on the ball of the earth, and how far it is from the middle of the view', () => {
    const near = now({ order: PARIS })?.nearest?.earthquakes;
    expect(near).toMatchObject({ lat: 37.1, lng: 37.0 });
    expect(near?.km).toBeCloseTo(3072.8, 0);
  });
  it('the way over the date line is the short one', () => {
    const near = now({ order: { ts: 1_000, lat: -17, lng: 179, zoom: 9 } })?.nearest?.earthquakes;
    expect(near).toMatchObject({ lat: -17.8, lng: -178.6 });
    expect(near?.km).toBeCloseTo(269.7, 0);
  });
  it('none is told where one stands in view, where the layer has none on the earth, where its rows still come, and where it has no one spot', () => {
    expect(now({ order: { ts: 1_000, bbox: [25.6, 35.8, 44.8, 42.1], padding: 40, maxZoom: 12 } })?.nearest).toEqual({});
    expect(now({ order: PARIS, data: { earthquakes: [] } })).toMatchObject({ rows: { earthquakes: 0 }, nearest: {} });
    expect(now({ order: PARIS, data: {} })).toMatchObject({ coming: ['earthquakes'], nearest: {} });
    expect(now({ order: PARIS, active: { cables: true }, data: { submarine_cables: [{ lat: 10, lng: 10 }] } })?.nearest).toEqual({});
  });
  it('a row with no place of its own is no nearest one', () => {
    expect(now({ order: PARIS, data: { earthquakes: [{ lat: null, lng: 2 }, { lat: 60, lng: 10 }] } })?.nearest?.earthquakes).toMatchObject({ lat: 60, lng: 10 });
  });
});

describe('a layer that is not known is left out, never told as 0', () => {
  const box = { west: 2, south: 48, east: 3, north: 49 };
  it('its rows have not come yet: it is on its way, and who asks may wait for it', () => expect(rowsInView({ fires: true }, {}, 9, box, false)).toEqual({ rows: {}, coming: ['fires'] }));
  it('it is off', () => expect(rowsInView({ earthquakes: false, fires: false }, { earthquakes: QUAKES }, 9, box, false)).toEqual({ rows: {}, coming: [] }));
  it('it has no one spot, or it moves on', () => expect(rowsInView({ cables: true, day_night: true, terrain_3d: true, cyber_attacks: true, satellites: true, sat_science: true }, { submarine_cables: [{}], cyber_attacks: [{}], satellites: [{ lat: 1, lng: 1 }] }, 9, box, false)).toEqual({ rows: {}, coming: [] }));
  it('its question is still out: the rows of the last question are no answer to this one', () => expect(rowsInView({ news_probe: true }, { news_probe: [{ lat: 52, lng: 21 }] }, 9, box, false)).toEqual({ rows: {}, coming: [] }));
  it('its rows come bit by bit: none is told only when all are in, some at once', () => {
    const far = { cameras: [{ lat: 51.5, lng: -0.1 }] }, near = { cameras: [{ lat: 48.86, lng: 2.35 }] };
    expect(rowsInView({ cctv: true }, far, 9, box, false)).toEqual({ rows: {}, coming: ['cctv'] });
    expect(rowsInView({ cctv: true, cctv_previews: true }, far, 9, box, true)).toEqual({ rows: { cctv: 0, cctv_previews: 0 }, coming: [] });
    expect(rowsInView({ cctv: true }, near, 9, box, false)).toEqual({ rows: { cctv: 1 }, coming: [] });
    expect(rowsInView({ malware: true }, { malware_threats: [] }, 9, box, true)).toEqual({ rows: {}, coming: ['malware'] });
  });
  it('a layer that came and holds nothing is told: it is on, and there is none', () => expect(rowsInView({ weather: true }, { weather_events: [] }, 9, box, false).rows).toEqual({ weather: 0 }));
  it('a row of the catalogue with a paint of its own is counted by the name that it has there', () => {
    expect(rowsInView({ power_plants: true, nasa_events: true }, { power_plants: [{ lat: 48.5, lng: 2.5 }], nasa_events: [{ lat: 37, lng: 15 }] }, 9, box, false).rows).toEqual({ power_plants: 1, nasa_events: 0 });
  });
});

describe('the planes that are drawn', () => {
  const sky = Array.from({ length: 20 }, () => ({ lat: 48.5, lng: 2.5 })), box = { west: 2, south: 48, east: 3, north: 49 };
  it('near by each one, from far away one of ten, and that is what is counted', () => {
    expect(rowsInView({ flights: true }, { commercial_flights: sky }, EACH_PLANE_FROM, box, false).rows).toEqual({ flights: 20 });
    expect(rowsInView({ flights: true }, { commercial_flights: sky }, EACH_PLANE_FROM - 0.1, box, false).rows).toEqual({ flights: 2 });
    expect(rowsInView({ private: true, jets: true, military: true }, { private_flights: sky, private_jets: sky, military_flights: sky }, 4, box, false).rows).toEqual({ private: 10, jets: 10, military: 20 });
  });
});

describe('where the camera comes to stand', () => {
  it('a wide box fits by its width, a tall one by its height', () => {
    const wide = boxAt(aimAt([-10, 40, 30, 45], 0, 12, SIZE), SIZE);
    expect([wide.west, wide.east].map(v => Math.round(v))).toEqual([-10, 30]);
    const tall = boxAt(aimAt([10, 30, 12, 60], 0, 12, SIZE), SIZE);
    expect([tall.south, tall.north].map(v => Math.round(v))).toEqual([30, 60]);
  });
  it('no nearer than the order allows, and a box over the date line has its middle in the Pacific', () => {
    expect(aimAt([2.34, 48.85, 2.35, 48.86], 40, 12, SIZE).zoom).toBe(12);
    expect(aimAt([139.7, 35, -122.4, 38], 40, 12, SIZE).lng).toBeCloseTo(-171.35, 2);
    expect(aimAt([2, 48, 2, 48], 40, 12, SIZE).zoom).toBe(12);
  });
  it('a row on the other side of the date line is in view of a box that goes over it', () => {
    const box = boxAt({ lat: 0, lng: 179, zoom: 5 }, SIZE);
    expect(rowsInView({ earthquakes: true }, { earthquakes: [{ lat: 0, lng: -178 }, { lat: 0, lng: 150 }] }, 5, box, false).rows).toEqual({ earthquakes: 1 });
  });
});

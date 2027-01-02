// WHERE THE CAMERA GOES for a thing that was asked for without a place: "Show me the news channels." over one street.
import { describe, expect, it } from 'vitest';
import { Asked, FEW, PATIENCE_MS, TOO_LATE_MS, wholeEarth, WHOLE_EARTH_ZOOM } from './go-see';
import { boxAt, inViewNow, type Aim } from './in-view';

const SIZE = { width: 900, height: 700 };
const STREET: Aim = { lat: 37.77, lng: -122.42, zoom: 15.6 }, PARIS: Aim = { lat: 48.86, lng: 2.35, zoom: 11.7 }, EARTH: Aim = { lat: 20, lng: 10, zoom: WHOLE_EARTH_ZOOM };
const at = (lat: number, lng: number) => ({ lat, lng });
const CHANNELS = [at(51.5, -0.1), at(48.86, 2.3), at(25.3, 51.5), at(40.7, -74), at(33.7, -84.4)];
const UP = expect.objectContaining({ zoom: WHOLE_EARTH_ZOOM, pitch: 0 });

/** What the page holds, with its camera at this place. */
const seen = (camera: Aim | null, on: string[], data: Record<string, unknown>, now = 1_060, camerasAreIn = true) => {
  const active = Object.fromEntries(on.map((id) => [id, true]));
  return { active, data, camerasAreIn, now, inView: inViewNow({ active, data, camerasAreIn, order: null, camera: camera && { ...camera, bounds: boxAt(camera, SIZE) }, size: SIZE, now }) };
};
const ask = (...on: string[]): Asked => { const asked = new Asked(); asked.layers(on, 1_000); return asked; };

describe('a layer with spots', () => {
  it('"Show me the news channels." over a street without one: up, to the whole earth, and once', () => {
    const asked = ask('live_news'), now = seen(STREET, ['live_news'], { live_feeds: CHANNELS });
    expect(asked.next(now)).toEqual(UP);
    expect(asked.next(now)).toBeNull();
  });
  it('one alone in view is as good as none; a few are enough', () => {
    expect(ask('live_news').next(seen(PARIS, ['live_news'], { live_feeds: CHANNELS }))).toEqual(UP);
    const near = Array.from({ length: FEW }, (_, i) => at(48.85 + i / 100, 2.35));
    expect(ask('live_news').next(seen(PARIS, ['live_news'], { live_feeds: [...CHANNELS, ...near] }))).toBeNull();
  });
  it('a layer that has fewer than a few on the whole earth, all of them in view: it stays', () => {
    expect(ask('earthquakes').next(seen(PARIS, ['earthquakes'], { earthquakes: [at(48.86, 2.36)] }))).toBeNull();
  });
  it('the whole earth is in view already: it stays', () => {
    expect(ask('live_news').next(seen(EARTH, ['live_news'], { live_feeds: CHANNELS }))).toBeNull();
  });
  it('nothing of it is anywhere: the camera is not sent to an empty earth', () => {
    expect(ask('weather').next(seen(PARIS, ['weather'], { weather_events: [] }))).toBeNull();
  });
  it('its rows are still on their way: it waits for them, and goes when they come', () => {
    const asked = ask('fires');
    expect(asked.next(seen(PARIS, ['fires'], {}))).toBeNull();
    expect(asked.next(seen(PARIS, ['fires'], { fires: CHANNELS }, 3_000))).toEqual(UP);
  });
  it('rows that come much later than the order move nothing: he looks at something else by then', () => {
    const asked = ask('fires');
    expect(asked.next(seen(PARIS, ['fires'], { fires: CHANNELS }, 1_001 + TOO_LATE_MS))).toBeNull();
    expect(asked.next(seen(PARIS, ['fires'], { fires: CHANNELS }, 1_060))).toBeNull();
  });
  it('rows that come bit by bit: the first ones may lie elsewhere, so it waits a moment, and not for all of them', () => {
    const some = { cameras: CHANNELS };
    const asked = ask('cctv');
    expect(asked.next(seen(PARIS, ['cctv'], some, 1_060, false))).toBeNull();
    expect(asked.next(seen(PARIS, ['cctv'], some, 1_000 + PATIENCE_MS, false))).toEqual(UP);
  });
  it('two at once: one of them in view is enough', () => {
    const near = Array.from({ length: FEW }, (_, i) => at(48.85 + i / 100, 2.35));
    expect(ask('live_news', 'fires').next(seen(PARIS, ['live_news', 'fires'], { live_feeds: CHANNELS, fires: near }))).toBeNull();
  });
});

describe('a thing as large as the earth, and the mountains', () => {
  it('cables, the night, satellites: from one town nothing of them is seen, so it goes up', () => {
    for (const id of ['cables', 'day_night', 'satellites', 'cyber_attacks']) {
      expect(ask(id).next(seen(PARIS, [id], {}))).toEqual(UP);
      expect(ask(id).next(seen(EARTH, [id], {}))).toBeNull();
    }
  });
  it('the mountains: from one town or one country to the high ground; a whole part of the earth shows them in their tint', () => {
    expect(ask('terrain_elevation').next(seen(PARIS, ['terrain_elevation'], {}))).toBe('heights');
    expect(ask('terrain_elevation').next(seen({ ...PARIS, zoom: 5.4 }, ['terrain_elevation'], {}))).toBe('heights');
    expect(ask('terrain_elevation').next(seen({ ...PARIS, zoom: 3.5 }, ['terrain_elevation'], {}))).toBeNull();
    expect(ask('terrain_elevation').next(seen(EARTH, ['terrain_elevation'], {}))).toBeNull();
  });
  it('"Show me the mountains of Switzerland.": from the whole country down to its own; a town shows them already, and a whole part of the earth stays', () => {
    const box = [5.95, 45.82, 10.5, 47.81] as const, named = (zoom: number) => {
      const asked = ask('terrain_elevation');
      asked.camera(box);
      return asked.next(seen({ lat: 46.8, lng: 8.2, zoom }, ['terrain_elevation'], {}));
    };
    expect(named(7.1)).toEqual(box);
    expect(named(11)).toBeNull();
    expect(named(2.6)).toBeNull();
  });
  it('the houses have their own way down, and an answer to a question of his stands where he asked', () => {
    expect(ask('terrain_3d').next(seen(PARIS, ['terrain_3d'], {}))).toBeNull();
    expect(ask('news_probe').next(seen(PARIS, ['news_probe'], {}))).toBeNull();
  });
});

describe('what ends it', () => {
  const news = seen(STREET, ['live_news'], { live_feeds: CHANNELS });
  it('an order with a place: "Show me earthquakes over Paris." stays over Paris, and "none there" stays true', () => {
    const asked = ask('earthquakes');
    asked.camera([2.22, 48.81, 2.47, 48.9]);
    expect(asked.next(seen(PARIS, ['earthquakes'], { earthquakes: CHANNELS.slice(2) }))).toBeNull();
  });
  it('his hand on the map, while the rows are on their way', () => {
    const asked = ask('fires');
    expect(asked.next(seen(PARIS, ['fires'], {}))).toBeNull();
    asked.camera();
    expect(asked.next(seen(PARIS, ['fires'], { fires: CHANNELS }, 2_000))).toBeNull();
  });
  it('"Take everything off.": nothing goes on, so nothing is to be seen; and the order before it is over', () => {
    const asked = ask('live_news');
    asked.layers([], 1_020);
    expect(asked.next(news)).toBeNull();
  });
  it('before the map has settled once nobody knows what is in view', () => {
    const asked = ask('live_news');
    expect(asked.next(seen(null, ['live_news'], { live_feeds: CHANNELS }))).toBeNull();
    expect(asked.next(news)).toEqual(UP);
  });
  it('a slow answer can tell whether it still stands for the last order', () => {
    const asked = ask('terrain_elevation'), { turn } = asked;
    asked.camera();
    expect(asked.turn).not.toBe(turn);
  });
});

describe('the side of the earth that is seen', () => {
  /** The fifteen channels of the page (api/live-news): four in New York, two near it, five from London to Doha, four in Asia. */
  const NEWS = [...Array.from({ length: 4 }, () => at(40.76, -73.98)), at(38.9, -77.04), at(43.64, -79.39), at(51.5, -0.12), at(48.83, 2.28), at(52.51, 13.38), at(25.29, 51.53), at(55.76, 37.62), at(35.69, 139.69), at(1.29, 103.85), at(28.61, 77.21), at(39.9, 116.41)];
  const RAD = Math.PI / 180, far = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.acos(Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD) + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((a.lng - b.lng) * RAD)) / RAD;
  const shown = (from: { lat: number; lng: number }) => NEWS.filter((spot) => far(from, spot) < 70).length;
  it('"Show me the news channels." behind a street of San Francisco: it turns to where most of them stand', () => {
    const to = ask('live_news').next(seen(STREET, ['live_news'], { live_feeds: NEWS }));
    expect(to).toEqual(UP);
    expect(shown(wholeEarth(STREET))).toBeLessThan(7);
    expect(shown(to as { lat: number; lng: number })).toBeGreaterThanOrEqual(8);
  });
  it('it is not turned while nearly as many are seen from where it stood', () => {
    const rome = { lat: 41.9, lng: 12.5 }, near = [at(48, 2), at(52, 13), at(25, 51), at(9, -13)];
    expect(wholeEarth(rome, near)).toEqual({ lat: 20, lng: 12.5, zoom: WHOLE_EARTH_ZOOM, pitch: 0 });
  });
  it('spots on both sides of the line where the days change stand in the middle, not behind it', () => {
    const { lng } = wholeEarth({ lat: 48.86, lng: 2.35 }, [at(-17, 178), at(-14, -171), at(-21, -175), at(-9, 170)]);
    expect(Math.abs(lng)).toBeGreaterThan(165);
  });
});

it('the whole earth: turned to where the camera stood, from straight above, no pole in the middle', () => {
  expect(wholeEarth(STREET)).toEqual({ lat: 20, lng: -122.42, zoom: WHOLE_EARTH_ZOOM, pitch: 0 });
  expect(wholeEarth({ lat: -54.8, lng: -68.3 }).lat).toBe(-20);
  expect(wholeEarth({ lat: 3, lng: 7 }).lat).toBe(3);
});

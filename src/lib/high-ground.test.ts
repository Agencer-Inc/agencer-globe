// THE MOUNTAINS ARE FOUND BY THE LAND'S OWN HEIGHTS: made-up ranges here, the same way to them as with the true ones.
import { describe, expect, it, vi } from 'vitest';
import { highGround, HIGH, mountainsOf, tilesFor, type Bbox, type Land, type Place } from './high-ground';
import { TERRAIN_MIN_ZOOM } from './map-terrain';
import { FROM_THE_SIDE } from './stand-up';

const PARIS = { lat: 48.86, lng: 2.35 }, SIZE = 64;
/** Some ranges: where the top stands, how high, and how many degrees it is wide. */
const ALPS = { lat: 45.9, lng: 7.6, top: 3_400, wide: 2 }, MASSIF = { lat: 45.5, lng: 2.8, top: 1_500, wide: 1.4 }, HIGHLANDS = { lat: 57, lng: -4.6, top: 900, wide: 2 };
type Range = typeof ALPS;
const heightAt = (ranges: readonly Range[]) => (lat: number, lng: number) =>
  Math.max(20, ...ranges.map(range => range.top * (1 - Math.hypot(lat - range.lat, (lng - range.lng) * 0.7) / range.wide)));

function landOf(tile: { z: number; x: number; y: number }, height: (lat: number, lng: number) => number): Land {
  const side = 2 ** tile.z;
  return { ...tile, size: SIZE, metres: (px, py) => {
    const down = (tile.y + (py + 0.5) / SIZE) / side;
    return height((Math.atan(Math.sinh(Math.PI * (1 - 2 * down))) * 180) / Math.PI, ((tile.x + (px + 0.5) / SIZE) / side) * 360 - 180);
  } };
}
const find = (where: Place | Bbox, ...ranges: Range[]) => highGround(where, tilesFor(where).map(tile => landOf(tile, heightAt(ranges))));
const isAt = (found: Place | null, { lat, lng }: Place) => {
  expect(found).not.toBeNull();
  expect(Math.hypot(found!.lat - lat, found!.lng - lng)).toBeLessThan(0.6);
};

describe('the mountains nearest to a place', () => {
  it('"Show me the mountains." over Paris: the top of the range that begins there, not its first low hills', () => isAt(find(PARIS, ALPS, MASSIF), ALPS));
  it('a higher range far behind the nearest one is not taken', () => isAt(find(PARIS, MASSIF, { lat: 41, lng: 11, top: 4_000, wide: 1 }), MASSIF));
  it('hills alone are no mountains: none is found, and the page shows the whole earth', () => expect(find(PARIS, { ...MASSIF, top: HIGH - 50 })).toBeNull());
  it('beside the date line the land on its other side counts as near', () => {
    expect(tilesFor({ lat: 0, lng: 179.9 }).map(({ x }) => x).sort((a, b) => a - b)).toEqual([0, 0, 15, 15]);
    isAt(find({ lat: 0, lng: 179.9 }, { lat: 1, lng: -178, top: 3_000, wide: 1.5 }), { lat: 1, lng: -178 });
  });
});

describe('the mountains of a place that he named', () => {
  const SWITZERLAND: Bbox = [5.95, 45.82, 10.5, 47.81], SCOTLAND: Bbox = [-7.7, 54.6, -0.7, 58.7];
  it('the highest ground inside the box, also where a higher one stands beside it', () => {
    isAt(find(SWITZERLAND, ALPS, { lat: 45.2, lng: 6.9, top: 4_500, wide: 0.4 }), ALPS);
  });
  it('a land with low mountains has them, too; a flat land has none', () => {
    isAt(find(SCOTLAND, HIGHLANDS), HIGHLANDS);
    expect(find([3.36, 50.75, 7.23, 53.55], HIGHLANDS)).toBeNull();
  });
  it('four pictures at the most, as near as that allows, and a box over the date line is one piece', () => {
    for (const box of [SWITZERLAND, SCOTLAND, [-75.6, -55.9, -66.4, -17.5], [-125, 24, -67, 49], [177, -19.2, -178, -16]] as Bbox[]) {
      const tiles = tilesFor(box);
      expect(tiles.length).toBeLessThanOrEqual(4);
      expect(tiles.length).toBeGreaterThan(0);
    }
    expect(tilesFor(SWITZERLAND)[0]!.z).toBeGreaterThan(tilesFor([-125, 24, -67, 49])[0]!.z);
  });
});

describe('the camera', () => {
  const load = vi.fn(async (_url: string, _signal: AbortSignal) => new ArrayBuffer(0));
  const read = async (_png: ArrayBuffer, tile: { z: number; x: number; y: number }) => landOf(tile, heightAt([ALPS]));
  it('over the top, so close that the ground is raised, and from the side', async () => {
    const at = await mountainsOf(PARIS, load, read);
    isAt(at, ALPS);
    expect(at!.zoom).toBeGreaterThan(TERRAIN_MIN_ZOOM);
    expect(at!.pitch).toBe(FROM_THE_SIDE);
    expect(load.mock.calls.map(([url]) => url)).toEqual(tilesFor(PARIS).map(({ z, x, y }) => `osiris-dem://${z}/${x}/${y}`));
  });
  it('one picture that does not come is left out; without any there is no answer', async () => {
    let n = 0;
    const one = vi.fn(async () => { n += 1; if (n === 1) throw new Error('refused'); return new ArrayBuffer(0); });
    isAt(await mountainsOf(PARIS, one, read), ALPS);
    expect(await mountainsOf(PARIS, async () => { throw new Error('refused'); }, read)).toBeNull();
  });
});

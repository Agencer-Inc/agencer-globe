// THE CAMERA for the houses and the mountains: down and to the side, and back again, without stopping a flight to the next place.
import { describe, expect, it, vi } from 'vitest';
import { FROM_THE_SIDE, seeFromTheSide, type Tilt } from './stand-up';

/** A map whose moves are over at once, unless `moving` says that one still runs. */
function mapAt(zoom: number, pitch = 0) {
  const waits = new Set<() => void>(), at = { zoom, pitch, moving: false };
  return {
    at, waits,
    getZoom: () => at.zoom, getPitch: () => at.pitch, isMoving: () => at.moving,
    easeTo: vi.fn((to: { zoom?: number; pitch?: number }) => { at.zoom = to.zoom ?? at.zoom; at.pitch = to.pitch ?? at.pitch; }),
    once: (_: string, f: () => void) => { waits.add(f); }, off: (_: string, f: () => void) => { waits.delete(f); },
    lands: (there: { zoom: number }) => { Object.assign(at, there, { moving: false }); for (const f of [...waits]) { waits.delete(f); f(); } },
  };
}
type Fake = ReturnType<typeof mapAt>;
const see = (map: Fake, houses: boolean, mountains: boolean, order: number, last: { current: Tilt | null }) =>
  seeFromTheSide(map as unknown as Parameters<typeof seeFromTheSide>[0], { houses, mountains, order }, last);

describe('the houses', () => {
  it('"Show me the buildings of San Francisco in 3D.": behind the flight down to the streets, from the side', () => {
    const map = mapAt(1.8), last = { current: null };
    map.at.moving = true;
    see(map, true, false, 1, last);
    expect(map.easeTo).not.toHaveBeenCalled();
    map.lands({ zoom: 11 });
    expect(map.at).toMatchObject({ zoom: 15.6, pitch: 55 });
  });
  it('"Take everything off.": upright, and as high as before it went down', () => {
    const map = mapAt(11), last = { current: null };
    see(map, true, false, 1, last);
    see(map, false, false, 1, last);
    expect(map.at).toMatchObject({ zoom: 11, pitch: 0 });
  });
  it('the next order names a place: its flight is not stopped by a move of ours', () => {
    const map = mapAt(11), last = { current: null };
    see(map, true, false, 1, last);
    map.easeTo.mockClear();
    map.at.moving = true;
    see(map, false, false, 2, last);
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.waits.size).toBe(0);
  });
  it('a hand that went farther up is not pulled down again', () => {
    const map = mapAt(11), last = { current: null };
    see(map, true, false, 1, last);
    map.at.zoom = 6;
    see(map, false, false, 1, last);
    expect(map.at).toMatchObject({ zoom: 6, pitch: 0 });
  });
  it('from a whole country nothing is moved', () => {
    const map = mapAt(5);
    see(map, true, false, 1, { current: null });
    expect(map.easeTo).not.toHaveBeenCalled();
  });
});

describe('the mountains', () => {
  it('where the ground is raised they are seen from the side, from where the camera stands', () => {
    const map = mapAt(10.8), last = { current: null };
    see(map, false, true, 1, last);
    expect(map.at).toMatchObject({ zoom: 10.8, pitch: FROM_THE_SIDE });
    see(map, false, false, 1, last);
    expect(map.at).toMatchObject({ zoom: 10.8, pitch: 0 });
  });
  it('a whole land is seen from above, also behind a tilt', () => {
    const map = mapAt(7.2, FROM_THE_SIDE);
    see(map, false, true, 2, { current: null });
    expect(map.at).toMatchObject({ zoom: 7.2, pitch: 0 });
  });
  it('an order that comes while it waits for a flight takes the wait back', () => {
    const map = mapAt(10.8);
    map.at.moving = true;
    see(map, false, true, 1, { current: null })?.();
    expect(map.waits.size).toBe(0);
  });
});

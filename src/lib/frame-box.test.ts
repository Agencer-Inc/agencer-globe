import { describe, expect, it } from 'vitest';
import { frameBoxFor } from './frame-box';

/**
 * The box a CAMERA should frame for a place (Dec 3 ride: Tokyo, France,
 * Portugal, the Netherlands framed mostly ocean).
 *
 * A place's published box covers its whole legal shape, far islands and
 * overseas territories included, and that box is right for SEARCHING an area
 * ("earthquakes in Portugal" must keep the Azores). For LOOKING at a place it
 * is wrong. frameBoxFor takes the shape, starts from the piece that holds the
 * place's own point, and takes in every piece lying close to what it has so
 * far (relative to its size), so a coastal island or an island chain stays
 * and a territory an ocean away does not. undefined means "frame the published
 * box": one piece, nothing left out, or a shape it will not judge.
 */

/** A square piece of land: [west, south] corner and its side, in degrees. */
const sq = (w: number, s: number, side: number): number[][][] => [[
  [w, s], [w + side, s], [w + side, s + side], [w, s + side], [w, s],
]];
const multi = (...pieces: number[][][][]) => ({ type: 'MultiPolygon', coordinates: pieces });

describe('frameBoxFor', () => {
  it('frames the mainland and leaves out an island an ocean away (Portugal and the Azores)', () => {
    const mainland = sq(-9, 37, 4);
    const azores = sq(-28, 37.5, 1);
    expect(frameBoxFor(multi(mainland, azores), { lat: 39, lng: -7 })).toEqual([-9, 37, -5, 41]);
  });

  it('keeps an island close to the coast (Italy keeps Sicily)', () => {
    const mainland = sq(8, 39, 6);
    const sicily = sq(12, 36.5, 2);
    expect(frameBoxFor(multi(mainland, sicily), { lat: 42, lng: 11 })).toBeUndefined();
  });

  it('keeps the near pieces and drops the far one in one shape', () => {
    const mainland = sq(8, 39, 6);
    const sicily = sq(12, 36.5, 2);
    const farAway = sq(50, -20, 1);
    expect(frameBoxFor(multi(mainland, sicily, farAway), { lat: 42, lng: 11 })).toEqual([8, 36.5, 14, 45]);
  });

  it('follows an island chain link by link', () => {
    const a = sq(0, 0, 2);
    const b = sq(2.5, 0, 1);
    const c = sq(4, 0, 1);
    const far = sq(30, 0, 1);
    expect(frameBoxFor(multi(a, b, c, far), { lat: 1, lng: 1 })).toEqual([0, 0, 5, 2]);
  });

  it('starts from the largest piece when the point is in none of them', () => {
    const big = sq(0, 0, 4);
    const small = sq(40, 0, 1);
    expect(frameBoxFor(multi(big, small), { lat: 20, lng: 20 })).toEqual([0, 0, 4, 4]);
  });

  it('starts from the piece holding the point even when it is not the largest', () => {
    const big = sq(0, 0, 4);
    const small = sq(40, 0, 1);
    expect(frameBoxFor(multi(big, small), { lat: 0.5, lng: 40.5 })).toEqual([40, 0, 41, 1]);
  });

  it('has nothing to say about a shape of one piece', () => {
    expect(frameBoxFor({ type: 'Polygon', coordinates: sq(0, 0, 2) }, { lat: 1, lng: 1 })).toBeUndefined();
  });

  it('will not judge a shape with a piece across the 180th meridian', () => {
    const mainland = sq(100, 50, 40);
    const across = [[[170, 60], [-170, 60], [-170, 65], [170, 65], [170, 60]]];
    expect(frameBoxFor(multi(mainland, across), { lat: 55, lng: 110 })).toBeUndefined();
  });

  it('has nothing to say about a missing, a point or a broken shape', () => {
    expect(frameBoxFor(undefined, { lat: 0, lng: 0 })).toBeUndefined();
    expect(frameBoxFor({ type: 'Point', coordinates: [1, 2] }, { lat: 2, lng: 1 })).toBeUndefined();
    expect(frameBoxFor({ type: 'MultiPolygon', coordinates: [[['x']]] }, { lat: 0, lng: 0 })).toBeUndefined();
  });
});

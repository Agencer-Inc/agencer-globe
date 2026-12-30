import { describe, expect, it } from 'vitest';
import { LOOKS } from './look';
import { isLight, sightOf } from './globe-edge';

/**
 * The edge is found by asking how near a line of sight passes the globe's
 * centre, out of MapLibre's own matrix. These cases build that matrix the way
 * MapLibre does (a perspective, then a push back from the unit sphere,
 * maplibre-gl-dev.mjs:13070-13085) and hold the answer against school geometry.
 */

type Matrix = number[];
const times = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => {
  const [c, r] = [Math.floor(i / 4), i % 4];
  return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + r] * b[c * 4 + k], 0);
});
const perspective = (fov: number, aspect: number, near: number, far: number): Matrix => {
  const f = 1 / Math.tan(fov / 2);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
};
const back = (d: number): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -d, 1];
const turn = (a: number): Matrix => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];

/** How near the line of sight through x, y passes the centre, in radii. */
const passes = (matrix: ArrayLike<number>, x: number, y: number) => {
  const { eye, ahead, right, up } = sightOf(matrix)!;
  const d = [0, 1, 2].map((i) => ahead[i] + x * right[i] + y * up[i]);
  const long = Math.hypot(...d);
  const along = -eye.reduce((sum, v, i) => sum + v * d[i], 0) / long;
  return Math.hypot(...eye.map((v, i) => v + (along * d[i]) / long));
};

const FOV = 0.6435;
const DISTANCE = 5;
const ASPECT = 1.6;
const straight = times(perspective(FOV, ASPECT, 0.1, 50), back(DISTANCE));
/** Where the disc of a unit sphere seen from DISTANCE away ends on the screen: its half angle is asin(1/5). */
const EDGE = Math.tan(Math.asin(1 / DISTANCE)) / Math.tan(FOV / 2);

describe('sightOf', () => {
  it('finds the eye where the matrix put it, looking at the globe', () => {
    const { eye, ahead } = sightOf(straight)!;
    [0, 0, DISTANCE].forEach((v, i) => expect(eye[i]).toBeCloseTo(v, 6));
    expect(ahead[2]).toBeLessThan(0);
  });

  it('the screen\'s middle looks at the centre, and the edge of the disc passes at 1', () => {
    expect(passes(straight, 0, 0)).toBeCloseTo(0, 6);
    expect(passes(straight, 0, EDGE)).toBeCloseTo(1, 6);
    expect(passes(straight, EDGE / ASPECT, 0)).toBeCloseTo(1, 6);
    expect(passes(straight, 0, EDGE * 1.1)).toBeGreaterThan(1);
    expect(passes(straight, 0, EDGE * 0.9)).toBeLessThan(1);
  });

  it('holds with the globe turned, and in the 32-bit numbers the map hands over', () => {
    const turned = new Float32Array(times(straight, turn(0.9)));
    expect(passes(turned, 0, EDGE)).toBeCloseTo(1, 4);
    expect(passes(turned, 0, -EDGE)).toBeCloseTo(1, 4);
  });

  it('answers nothing for a matrix that has no way back', () => {
    expect(sightOf(new Float32Array(16))).toBeNull();
  });
});

it('the white looks and the light paper are the light ones: they get the shadow, never the glow', () => {
  expect(Object.entries(LOOKS).filter(([, row]) => isLight(row.land)).map(([name]) => name)).toEqual(['white', 'wmono', 'wpaper']);
});

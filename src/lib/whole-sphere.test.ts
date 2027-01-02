import { describe, expect, it } from 'vitest';
import { LEAST_ZOOM, leastZoom } from './whole-sphere';

describe('the whole sphere stands in a small picture too', () => {
  it('a picture with room for it: as before', () => {
    for (const [w, h] of [[900, 973], [1180, 933], [410, 700], [3000, 410]] as const) expect(leastZoom(w, h)).toBe(LEAST_ZOOM);
  });
  it('a narrow one: so much farther back as it is narrower, by its smaller side', () => {
    expect(leastZoom(205, 900)).toBeCloseTo(LEAST_ZOOM - 1);
    expect(leastZoom(320, 679)).toBeCloseTo(LEAST_ZOOM + Math.log2(320 / 410));
    expect(leastZoom(679, 320)).toBe(leastZoom(320, 679));
  });
  it('a picture that is not laid out yet says nothing, and a tiny one does not send it away for ever', () => {
    for (const [w, h] of [[0, 0], [320, 0], [Number.NaN, 500]] as const) expect(leastZoom(w, h)).toBe(LEAST_ZOOM);
    expect(leastZoom(1, 1)).toBe(leastZoom(120, 120));
  });
});

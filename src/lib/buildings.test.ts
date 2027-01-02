import { describe, expect, it } from 'vitest';
import { BUILDINGS_FROM, buildingColour, closeEnough } from './buildings';
import { LOOKS, wearing, type LookName } from './look';

describe('the buildings in 3D', () => {
  it('takes the camera from a whole town down to its streets, where a building has its height', () => {
    for (const town of [8, 10.4, 12, 14.4]) expect(closeEnough(town)).toBeGreaterThan(BUILDINGS_FROM + 1);
  });
  it('leaves a camera that is closer where it is, and one that shows a land or the whole earth, too', () => {
    expect(closeEnough(17)).toBe(17);
    for (const wide of [1.7, 4, 7.9]) expect(closeEnough(wide)).toBeUndefined();
  });
  it('wears the look, and without a look the colours of before', () => {
    expect(buildingColour()).toEqual(['interpolate', ['linear'], ['get', 'render_height'], 0, '#1a1a2e', 20, '#16213e', 50, '#0f3460', 120, '#533483', 300, '#e94560']);
    for (const name of Object.keys(LOOKS) as LookName[]) {
      const worn = wearing(name).worn!;
      expect(buildingColour(worn)).toContain(worn.border);
      expect(JSON.stringify(buildingColour(worn))).not.toContain('#e94560');
    }
  });
});

import { describe, expect, it } from 'vitest';
import { isNamedAtItsEnds } from './line-name';

const SFO = { lng: -122.379, lat: 37.6213, label: 'San Francisco' }, WAW = { lng: 20.9671, lat: 52.1657, label: 'Warsaw' };
const LINE = [[SFO.lng, SFO.lat], [-50, 70], [WAW.lng, WAW.lat]];

describe('the name of a line', () => {
  it('is not written once more where a named pin stands at each of its ends, whichever way it goes', () => {
    expect(isNamedAtItsEnds(LINE, [SFO, WAW])).toBe(true); expect(isNamedAtItsEnds([...LINE].reverse(), [WAW, { lng: 1, lat: 1, label: 'Here' }, SFO])).toBe(true);
    // A way over the date line counts its degrees on: 139.78 is -220.22 there.
    expect(isNamedAtItsEnds([[SFO.lng, SFO.lat], [-220.22, 35.55]], [SFO, { lng: 139.78, lat: 35.55, label: 'Tokyo' }])).toBe(true);
  });
  it('stands where one end has no name, where the pins are others, and where there is no line', () => {
    for (const pins of [[], [SFO], [SFO, { ...WAW, label: null }], [SFO, { ...WAW, label: '' }], [SFO, { ...WAW, lat: 50 }], [{ ...SFO, lng: -122.3 }, WAW]]) expect(isNamedAtItsEnds(LINE, pins)).toBe(false);
    expect(isNamedAtItsEnds([], [SFO, WAW])).toBe(false); expect(isNamedAtItsEnds([[SFO.lng, SFO.lat]], [SFO, WAW])).toBe(false);
  });
});

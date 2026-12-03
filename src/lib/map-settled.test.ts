import { describe, expect, it, vi } from 'vitest';
import { armSettledOnce } from './map-settled';

/**
 * The globe says it is ready once the map has SETTLED (Dec 3 ride, G1 on a
 * fresh page): a verb applied while the map was still drawing or running its
 * resting tilt was overrun, and the camera was moved off the place it had
 * flown to. "Settled" is the map's own `idle`: everything drawn, no camera
 * animation running. It is armed after the first projection setup has started
 * its tilt, so that idle cannot come before the tilt ends.
 */

/** A map that only knows `once`, which is all the helper may use. */
const fakeMap = () => {
  const waiting: Array<() => void> = [];
  return {
    once: vi.fn((type: string, fn: () => void) => { if (type === 'idle') waiting.push(fn); }),
    /** The map goes idle: everything registered for it runs once. */
    idle: () => { for (const fn of waiting.splice(0)) fn(); },
  };
};

describe('armSettledOnce', () => {
  it('reports settled at the next idle, not before', () => {
    const map = fakeMap();
    const onSettled = vi.fn();
    armSettledOnce(map, { current: false }, onSettled);
    expect(onSettled).not.toHaveBeenCalled();
    map.idle();
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it('arms once: a second call while armed adds no second report', () => {
    const map = fakeMap();
    const armed = { current: false };
    const onSettled = vi.fn();
    armSettledOnce(map, armed, onSettled);
    armSettledOnce(map, armed, onSettled);
    map.idle();
    map.idle();
    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(map.once).toHaveBeenCalledTimes(1);
  });

  it('arms nothing when there is nobody to tell', () => {
    const map = fakeMap();
    const armed = { current: false };
    armSettledOnce(map, armed, undefined);
    expect(map.once).not.toHaveBeenCalled();
  });
});

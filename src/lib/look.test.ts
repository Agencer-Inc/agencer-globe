import { describe, expect, it } from 'vitest';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { lookFromAddress } from './look';

/**
 * The look is read from the page address. With no look the globe is exactly
 * today's page; with look=hologram only the earth shows, on pure black, since
 * on the hologram tube black is nothing.
 */

/** Today's sky, word for word as the projection block set it. */
const TODAY_SKY = {
  'sky-color': '#04040A',
  'sky-horizon-blend': 0.5,
  'horizon-color': '#0a0a1a',
  'horizon-fog-blend': 0.3,
  'fog-color': '#04040A',
  'fog-ground-blend': 0.9,
};

const expectToday = (search: string) => {
  const look = lookFromAddress(search);
  expect(look.sky).toEqual(TODAY_SKY);
  expect(look.restingPitch).toBe(0);
  expect(look.returnPitch).toBe(20);
  expect(look.pageStyle).toBeUndefined();
  expect(look.toggleKeep).toBe(true);
};

describe('lookFromAddress', () => {
  it('gives today\'s globe when the address names no look', () => {
    expectToday('');
    expectToday('?control=1&layers=flights');
  });

  it('gives only the earth on black for look=hologram', () => {
    const look = lookFromAddress('?control=1&look=hologram');
    expect(look.sky).toEqual({
      'sky-color': '#000000',
      'horizon-color': '#000000',
      'fog-color': '#000000',
      'atmosphere-blend': 0,
    });
    expect(look.restingPitch).toBe(0);
    expect(look.returnPitch).toBe(0);
    expect(look.pageStyle).toEqual({ background: '#000' });
    expect(look.toggleKeep).toBeUndefined();
  });

  it('gives today\'s globe for an empty, wrong-case or unknown look', () => {
    expectToday('?look=');
    expectToday('?look=Hologram');
    expectToday('?look=holo');
  });

  it('hands out a fresh sky each read, so the map cannot share one between pages', () => {
    expect(lookFromAddress('').sky).not.toBe(lookFromAddress('').sky);
    expect(lookFromAddress('?look=hologram').sky).not.toBe(lookFromAddress('?look=hologram').sky);
  });

  // setSky drops a sky its validator rejects with only a console error, leaving the old sky on screen.
  it.each([['the default look', ''], ['the hologram look', '?look=hologram']])(
    'hands MapLibre a sky its style spec accepts: %s',
    (_name, search) => {
      const style = { version: 8 as const, sources: {}, layers: [], sky: lookFromAddress(search).sky };
      expect(validateStyleMin(style)).toEqual([]);
    },
  );
});

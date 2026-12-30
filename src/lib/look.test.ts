import { describe, expect, it } from 'vitest';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { EARLY_LOOK, LOOKS, lookFromAddress, menusOff } from './look';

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
    for (const search of ['', '?look=hologram', '?look=blue']) expect(lookFromAddress(search).sky, search).not.toBe(lookFromAddress(search).sky);
  });

  // setSky drops a sky its validator rejects with only a console error, leaving the old sky on screen.
  it.each([['the default look', ''], ['the hologram look', '?look=hologram'], ...Object.keys(LOOKS).map((name) => [`the look ${name}`, `?look=${name}`])])(
    'hands MapLibre a sky its style spec accepts: %s',
    (_name, search) => {
      const style = { version: 8 as const, sources: {}, layers: [], sky: lookFromAddress(search).sky };
      expect(validateStyleMin(style)).toEqual([]);
    },
  );
});

/** THE-GLOBES-HALF.md, 1, copied by hand: sea, land, border, coast, rim, dot, ground, ink. */
const TABLE: Array<[string, string]> = [
  ['blue', '#0C1838 #1D3068 #4A66B4 #3B57A6 #6E9BFF #7FE3B0 #14306B #F6F8FF'],
  ['white', '#D3DEE9 #FBFBF9 #B4BECB #A9B6C5 #FFFFFF #17804F #D3DAE6 #15181E'],
  ['dark', '#17191C #292B2F #54575E #44474E #9AA3B5 #7FE3B0 #1B1B1F #F4F4F6'],
  ['wmono', '#DBDBDD #FCFCFC #B9B9BD #A9A9AD #FFFFFF #111113 #CFCFD3 #0E0E10'],
  ['dmono', '#0B0B0C #232325 #555558 #434346 #8E8E92 #FFFFFF #000000 #FAFAFA'],
  ['wpaper', '#F3F0E7 #F3F0E7 #35322D #35322D #35322D #2B2925 #F3F0E7 #2B2925'],
  ['dpaper', '#1D1C1A #1D1C1A #CFC9BB #CFC9BB #CFC9BB #D3CDBF #1D1C1A #D3CDBF'],
];

describe('the table of the looks', () => {
  it('holds the seven looks of the app and no other', () => {
    expect(Object.keys(LOOKS)).toEqual(TABLE.map(([name]) => name));
  });

  it.each(TABLE)('?look=%s gives its own row', (name, row) => {
    const { worn } = lookFromAddress(`?control=1&menus=none&look=${name}`);
    expect(worn?.name).toBe(name);
    expect([worn?.sea, worn?.land, worn?.border, worn?.coast, worn?.rim, worn?.dot, worn?.ground, worn?.ink].join(' ')).toBe(row);
  });

  it('the page and the sky are the one ground the app sends, with no glow of the map\'s own', () => {
    const look = lookFromAddress('?look=white&ground=%23f9f5ee');
    expect(look.worn?.ground).toBe('#f9f5ee');
    expect(look.pageStyle).toEqual({ background: '#f9f5ee' });
    expect(look.sky).toEqual({ 'sky-color': '#f9f5ee', 'horizon-color': '#f9f5ee', 'fog-color': '#f9f5ee', 'atmosphere-blend': 0 });
    expect([look.restingPitch, look.returnPitch, look.toggleKeep]).toEqual([0, 0, true]);
    // The table itself is not written to.
    expect(lookFromAddress('?look=white').worn?.ground).toBe('#D3DAE6');
  });

  it('a ground that is no colour leaves the row\'s own', () => {
    for (const bad of ['red', '%23fff', '%23f9f5eeff', 'f9f5ee', 'url(x)', '']) expect(lookFromAddress(`?look=blue&ground=${bad}`).worn?.ground, bad).toBe('#14306B');
  });

  it('a ground without a look, and a look the table does not hold, leave today\'s globe', () => {
    for (const search of ['?ground=%23f9f5ee', '?look=Blue&ground=%23f9f5ee', '?look=toString', '?look=grey']) {
      expectToday(search);
      expect(lookFromAddress(search).worn, search).toBeUndefined();
    }
    expect(lookFromAddress('?look=hologram').worn).toBeUndefined();
  });
});

describe('menusOff', () => {
  it('reads menus=none and nothing else', () => {
    expect(menusOff('?control=1&menus=none&look=blue')).toBe(true);
    for (const search of ['', '?menus=', '?menus=None', '?menus=off', '?look=none', '?control=1']) expect(menusOff(search), search).toBe(false);
  });
});

describe('the ground before the first paint', () => {
  /** Runs the head's script on a page that holds nothing but its address and <html>. */
  const early = (search: string) => {
    const style: Record<string, string> = {};
    const page = { dataset: {} as Record<string, string>, style: { setProperty: (k: string, v: string) => { style[k] = v; } } };
    new Function('location', 'document', EARLY_LOOK)({ search }, { documentElement: page });
    return { look: page.dataset.look, ground: style['--look-ground'], menus: page.dataset.menus };
  };

  it('is the one lookFromAddress gives, for every look and every ground', () => {
    for (const name of Object.keys(LOOKS)) for (const ground of ['', '&ground=%23f9f5ee', '&ground=red']) {
      const search = `?look=${name}${ground}`;
      expect(early(search), search).toEqual({ look: name, ground: lookFromAddress(search).worn?.ground });
    }
  });

  it('touches nothing on the page as it was, the hologram or an unknown look', () => {
    for (const search of ['', '?control=1&layers=flights', '?look=', '?look=hologram', '?look=toString', '?ground=%23f9f5ee']) {
      expect(early(search), search).toEqual({ look: undefined, ground: undefined });
    }
  });

  it('marks a page without menus, with a look and without one', () => {
    expect(early('?menus=none')).toEqual({ menus: 'none' });
    expect(early('?menus=none&look=white')).toMatchObject({ menus: 'none', look: 'white' });
    for (const search of ['?menus=', '?menus=all&look=white']) expect(early(search).menus, search).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { routeTileRequest, tileProxyEnabled } from './tile-request';

/**
 * Where the map fetches its CARTO tiles (Dec 3 ride, the black globe).
 *
 * CARTO refuses the server-side proxy by its name: a tile its CDN has not
 * cached comes back 403 "you must send a CARTO Basemaps API key", so every new
 * place the camera flies to stayed black. The browser fetching CARTO itself is
 * CARTO's normal web-map use, so that is the default; the proxy is kept behind
 * NEXT_PUBLIC_TILE_PROXY=1 for a rig that needs it (a key, a network that
 * cannot reach the CDN).
 */
const TILE = 'https://tiles-a.basemaps.cartocdn.com/vectortiles/carto.streets/v1/11/971/785.mvt';
const ORIGIN = 'http://127.0.0.1:3000';

describe('routeTileRequest', () => {
  it('lets the browser fetch a CARTO tile itself when the proxy is off', () => {
    expect(routeTileRequest(TILE, { proxy: false, origin: ORIGIN })).toEqual({ url: TILE });
  });

  it('routes a CARTO tile through /api/proxy-tiles when the proxy is on', () => {
    expect(routeTileRequest(TILE, { proxy: true, origin: ORIGIN })).toEqual({
      url: `${ORIGIN}/api/proxy-tiles?url=${encodeURIComponent(TILE)}`,
    });
  });

  it('never routes another host through the proxy', () => {
    const other = 'https://tiles.example.org/1/2/3.png';
    expect(routeTileRequest(other, { proxy: true, origin: ORIGIN })).toEqual({ url: other });
  });
});

describe('tileProxyEnabled', () => {
  it('is on only for the exact string 1', () => {
    expect(tileProxyEnabled('1')).toBe(true);
  });

  it('is off when unset, empty, 0, false or true', () => {
    for (const v of [undefined, '', '0', 'false', 'true']) expect(tileProxyEnabled(v)).toBe(false);
  });
});

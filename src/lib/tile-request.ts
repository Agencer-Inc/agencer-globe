/**
 * Where the map fetches its CARTO tiles (Dec 3 ride, the black globe).
 *
 * CARTO refuses this fork's server-side tile proxy by its name: a tile its CDN
 * has not cached comes back 403 "you must send a CARTO Basemaps API key", so
 * every new place the camera flew to stayed black until something else redrew
 * it. The browser fetching CARTO itself is CARTO's normal web-map use, so that
 * is the default. The proxy stays, behind NEXT_PUBLIC_TILE_PROXY=1, for a rig
 * that needs it (a CARTO key added to the proxy, or a network that cannot reach
 * the CDN from the browser).
 */

/** The env var that routes CARTO tiles through /api/proxy-tiles. Off unless exactly '1'. */
export const TILE_PROXY_FLAG = 'NEXT_PUBLIC_TILE_PROXY';

/**
 * Exact match on '1', the same rule as NEXT_PUBLIC_EARTH_SERVER: '0' and
 * 'false' are what an operator types to mean OFF, and both are truthy strings.
 *
 * Takes the value, not the env object: Next inlines a NEXT_PUBLIC_ variable
 * into the browser bundle only where it is spelled out literally, so the
 * caller reads `process.env.NEXT_PUBLIC_TILE_PROXY` itself.
 */
export function tileProxyEnabled(value: string | undefined): boolean {
  return value === '1';
}

/** MapLibre's transformRequest for the basemap: CARTO through the proxy only when it is on. */
export function routeTileRequest(url: string, opts: { proxy: boolean; origin: string }): { url: string } {
  if (opts.proxy && url.includes('cartocdn.com')) {
    return { url: `${opts.origin}/api/proxy-tiles?url=${encodeURIComponent(url)}` };
  }
  return { url };
}

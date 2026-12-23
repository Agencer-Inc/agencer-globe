/**
 * THE GLOBE'S OWN BASE MAP (Row 317-3565; fg's ruling of Dec 21 2026: a base
 * map built into the pack, no internet).
 *
 * The map used to start from CARTO's style ADDRESS. With CARTO slow or out of
 * reach that address never loaded, so the map never loaded and the globe never
 * said it was ready. Now the page composes its one style itself:
 *
 * - Below BASEMAP_FLOOR everything drawn is a file this page serves itself
 *   from /basemap/ (land, lakes, borders, country and town names), written by
 *   tools/prepare-basemap.mjs from Natural Earth.
 * - CARTO's own layers stay in the same style, read from the fork's copy of
 *   CARTO's style (public/dark-matter-style.json), and draw only from the floor
 *   up. MapLibre asks a source for nothing while none of its layers is in zoom
 *   range, so CARTO is called only once someone looks closer.
 * - No glyphs address and no sprite. With no glyphs address MapLibre 6.7 draws
 *   every name with the Mac's own fonts (maplibre-gl-dev.mjs:1560-1566), and
 *   CARTO's icons are dropped: the built-in town dots are circles.
 * - `tiles` in the page's address (the Mac app's LOCAL ONLY) leaves CARTO out.
 */
import type { LayerSpecification, Map as MapLibreMap, SourceSpecification, StyleSpecification } from 'maplibre-gl';
import cartoCopy from '../../public/dark-matter-style.json';

/**
 * The zoom where CARTO's streets take over. Written for its first consumer,
 * the Mac app's pack (Law 6): Natural Earth at 1:50m is good to about here.
 */
export const BASEMAP_FLOOR = 6;

/**
 * The files under /basemap/, as tools/prepare-basemap.mjs names them. `.json`
 * and not `.geojson`: the analytics middleware skips `.json` (middleware.ts:57),
 * and a path it matches costs two analytics calls first.
 */
export const BASEMAP_FILES = {
  land: 'land.json',
  lakes: 'lakes.json',
  borders: 'borders.json',
  countries: 'countries.json',
  places: 'places.json',
} as const;

/**
 * False, the built-in map only, when the address carries `tiles` at all. The
 * brain writes `tiles=local` when the Mac app is LOCAL ONLY; any other value
 * reads the same, so a typo fails closed onto the map that needs no network.
 */
export function basemapNetwork(search: string): boolean {
  return !new URLSearchParams(search).has('tiles');
}

/** The pack's land and sea, which hand over to CARTO's at the floor. */
const PACK_GROUND = ['bm-water', 'bm-land', 'bm-lakes'];
/** CARTO's land: its one layer that paints with no tile at all. */
const CARTO_LAND = 'background';

type AnyLayer = LayerSpecification & { minzoom?: number; maxzoom?: number; layout?: Record<string, unknown>; paint?: Record<string, unknown> };

export function composeBasemap(carto: StyleSpecification, opts: { network: boolean; origin: string }): StyleSpecification {
  const cartoLayers = carto.layers as AnyLayer[];
  const of = (id: string) => cartoLayers.find((l) => l.id === id);
  const paint = (id: string) => of(id)?.paint ?? {};
  const font = (id: string) => of(id)?.layout?.['text-font'] as string[] | undefined;
  // CARTO's own colours: its background is the land, its water fill the sea.
  const water = (paint('water')['fill-color'] as string | undefined) ?? '#2C353C';
  const land = (paint('background')['background-color'] as string | undefined) ?? '#0e0e0e';
  const file = (name: string) => `${opts.origin}/basemap/${name}`;
  // With CARTO in the style its own names take over at the floor.
  const labelsEnd = opts.network ? { maxzoom: BASEMAP_FLOOR } : {};

  const sources: Record<string, SourceSpecification> = {
    'bm-land': { type: 'geojson', data: file(BASEMAP_FILES.land) },
    'bm-lakes': { type: 'geojson', data: file(BASEMAP_FILES.lakes) },
    'bm-borders': { type: 'geojson', data: file(BASEMAP_FILES.borders) },
    'bm-countries': { type: 'geojson', data: file(BASEMAP_FILES.countries) },
    'bm-places': { type: 'geojson', data: file(BASEMAP_FILES.places) },
  };
  const layers = [
    // With CARTO in the style its own land (its background) and sea take over at the
    // floor: past it the 1:50m coast would paint real land as sea under CARTO's streets.
    // That waits for CARTO's first tile (handOverToCarto), so a CARTO out of reach keeps the coast.
    { id: 'bm-water', type: 'background', paint: { 'background-color': water } },
    { id: 'bm-land', type: 'fill', source: 'bm-land', paint: { 'fill-color': land } },
    { id: 'bm-lakes', type: 'fill', source: 'bm-lakes', paint: { 'fill-color': water } },
    // CARTO's own country borders take over at the floor, as its names do.
    { id: 'bm-borders', type: 'line', source: 'bm-borders', ...labelsEnd, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: paint('boundary_country_inner') },
    {
      id: 'bm-country-label', type: 'symbol', source: 'bm-countries', ...labelsEnd,
      layout: { 'text-field': ['get', 'name'], 'text-font': font('place_country_1') ?? ['Open Sans Bold'], 'text-size': 11, 'text-transform': 'uppercase', 'text-max-width': 6, 'symbol-sort-key': ['get', 'rank'] },
      paint: paint('place_country_1'),
    },
    {
      id: 'bm-town-dot', type: 'circle', source: 'bm-places', minzoom: 3, ...labelsEnd,
      paint: { 'circle-radius': 2, 'circle-color': '#666' },
    },
    {
      id: 'bm-town-label', type: 'symbol', source: 'bm-places', minzoom: 3, ...labelsEnd,
      layout: { 'text-field': ['get', 'name'], 'text-font': font('place_city_dot_r4') ?? ['Open Sans Regular'], 'text-size': 11, 'text-anchor': 'left', 'text-offset': [0.5, 0], 'text-max-width': 8, 'symbol-sort-key': ['get', 'rank'] },
      paint: paint('place_city_dot_r4'),
    },
  ] as AnyLayer[];

  if (opts.network) {
    for (const l of cartoLayers) {
      // A layer that ends at or before the floor would never show.
      if (typeof l.maxzoom === 'number' && l.maxzoom <= BASEMAP_FLOOR) continue;
      const layer = structuredClone(l);
      layer.minzoom = Math.max(layer.minzoom ?? 0, BASEMAP_FLOOR);
      if (layer.layout) delete layer.layout['icon-image'];
      // Hidden until CARTO's first tile lands: with no tile it would paint the whole view.
      if (layer.id === CARTO_LAND) layer.layout = { ...layer.layout, visibility: 'none' };
      layers.push(layer);
    }
    Object.assign(sources, carto.sources);
  }
  return { version: 8, name: 'osiris-basemap', sources, layers };
}

/**
 * CARTO's first tile has landed: the pack's land and sea end at the floor and
 * CARTO's land shows. Called once; a second call changes nothing.
 */
export function handOverToCarto(map: Pick<MapLibreMap, 'getLayer' | 'setLayerZoomRange' | 'setLayoutProperty'>): void {
  for (const id of PACK_GROUND) if (map.getLayer(id)) map.setLayerZoomRange(id, 0, BASEMAP_FLOOR);
  if (map.getLayer(CARTO_LAND)) map.setLayoutProperty(CARTO_LAND, 'visibility', 'visible');
}

/** The style the page starts with, read from the page's own address. */
export function basemapStyle(search: string, origin: string): StyleSpecification {
  return composeBasemap(cartoCopy as unknown as StyleSpecification, { network: basemapNetwork(search), origin });
}

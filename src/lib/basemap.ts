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
import type { ErrorEvent, GeoJSONSource, LayerSpecification, Map as MapLibreMap, SourceSpecification, StyleSpecification } from 'maplibre-gl';
import cartoCopy from '../../public/dark-matter-style.json';
import { lookFromAddress, mix, type WornLook } from './look';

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

/**
 * Whose map this is, for the one line a page without menus shows. CARTO's words
 * are its own, from its style; the pack's map is Natural Earth, which asks for
 * none and is named all the same.
 */
export function basemapSource(search: string, satellite: boolean): string {
  if (!basemapNetwork(search)) return 'Natural Earth';
  if (satellite) return 'Esri World Imagery';
  return cartoCopy.sources.carto.attribution;
}

/** CARTO's land: its one layer that paints with no tile at all. */
const CARTO_LAND = 'background';
/** CARTO's vector tiles, as its style names the source. */
const CARTO_SOURCE = 'carto';
/** One polygon per CARTO tile that landed with data, with the zoom it landed at. */
const CARTO_SQUARES = 'carto-squares';
/**
 * A square paints only at zooms where MapLibre may draw its tile: its own, or standing in
 * up to 3 zooms out or 10 in (maplibre-gl-dev.mjs:5942-5945, :6148, :6306).
 */
const STAND_IN_ZOOMS = ['all', ['>=', ['get', 'z'], ['-', ['zoom'], 10]], ['<=', ['get', 'z'], ['+', ['zoom'], 3]]];

type AnyLayer = LayerSpecification & { source?: string; 'source-layer'?: string; minzoom?: number; maxzoom?: number; layout?: Record<string, unknown>; paint?: Record<string, unknown> };

const SEA = new Set(['bm-water', 'bm-lakes', 'water', 'waterway', 'water_name']);

/**
 * The colours one of the base map's layers takes from a row of the table: sea,
 * land, borders, coast and names. A layer that is none of these takes the land's
 * colour, so no piece of the dark map is left. Only colours: widths, zooms and
 * dashes stay as the style has them.
 */
export function wornPaint(layer: AnyLayer, worn: WornLook): Record<string, string> {
  const own = layer.paint ?? {};
  const kind = layer['source-layer'] ?? layer.id;
  const ground = SEA.has(kind) ? worn.sea : worn.land;
  // On paper sea and land are one, so the pencil's coast is strong and its borders faint.
  const border = worn.paper ? mix(worn.land, worn.border, 0.34) : worn.border;
  let paint: Record<string, string>;
  switch (layer.type) {
    case 'background': paint = { 'background-color': ground }; break;
    case 'circle': paint = { 'circle-color': border }; break;
    case 'symbol': paint = { 'text-color': worn.ink, 'text-halo-color': ground }; break;
    case 'line': {
      const borders = kind === 'boundary' || kind === 'bm-borders';
      // The wide band under a country's border stays land: only the line itself is drawn.
      const line = borders && layer.id !== 'boundary_country_outline' ? border
        : kind === 'transportation' ? mix(worn.land, border, 0.45) : ground;
      paint = { 'line-color': line };
      break;
    }
    case 'fill': {
      const coast = kind === 'bm-land' || kind === 'bm-lakes' || layer.id === 'water';
      paint = { 'fill-color': ground };
      if (coast) paint['fill-outline-color'] = worn.coast;
      else if ('fill-outline-color' in own) paint['fill-outline-color'] = ground;
      break;
    }
    default: paint = {};
  }
  // What the style draws clear (its water's shadow, its house numbers) stays clear.
  return Object.fromEntries(Object.entries(paint).filter(([key]) => own[key] !== 'transparent'));
}

export function composeBasemap(carto: StyleSpecification, opts: { network: boolean; origin: string; worn?: WornLook }): StyleSpecification {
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
      if (layer.id === CARTO_LAND) {
        // A background paints the whole view, CARTO's tile or none: CARTO's land paints only
        // the squares its tiles landed (handOverToCarto), with no antialias seam between them.
        const opacity = (layer.paint?.['background-opacity'] as number | undefined) ?? 1;
        layers.push({
          id: CARTO_LAND, type: 'fill', source: CARTO_SQUARES, minzoom: layer.minzoom,
          ...(typeof layer.maxzoom === 'number' ? { maxzoom: layer.maxzoom } : {}),
          filter: STAND_IN_ZOOMS,
          layout: { visibility: 'none' },
          paint: { 'fill-color': land, 'fill-opacity': opacity, 'fill-antialias': false },
        } as AnyLayer);
        continue;
      }
      layers.push(layer);
    }
    Object.assign(sources, carto.sources);
    sources[CARTO_SQUARES] = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  }
  const style: StyleSpecification = { version: 8, name: 'osiris-basemap', sources, layers };
  if (opts.worn) {
    for (const layer of layers) layer.paint = { ...layer.paint, ...wornPaint(layer, opts.worn) };
    // The page turns to another look at once. MapLibre's own 300 ms fade would leave the
    // old globe standing on the new ground (maplibre-gl-dev.mjs:15242-15248).
    style.transition = { duration: 0, delay: 0 };
  }
  return style;
}

/** The web-mercator square of tile z/x/y, as a lng/lat polygon with an id and a zoom. */
function tileSquare(id: string, zoom: number, z: number, x: number, y: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const n = 2 ** z;
  const lng = (i: number) => (i / n) * 360 - 180;
  const lat = (j: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  const [w, e, north, s] = [lng(x), lng(x + 1), lat(y), lat(y + 1)];
  return { type: 'Feature', id, properties: { z: zoom }, geometry: { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, north], [w, north], [w, s]]] } };
}

type TileEvent = { sourceId?: string; tile?: { tileID?: { overscaledZ?: number; canonical?: { z: number; x: number; y: number } }; latestFeatureIndex?: unknown } };

/**
 * CARTO's land, over the pack's land and sea, tile by tile: a CARTO tile that lands with
 * data adds its square, and one that errors or lands empty (a 404) takes that tile's square
 * away, so the pack's coast and sea show there. Call once, on a new map.
 */
export function handOverToCarto(map: Pick<MapLibreMap, 'on' | 'getSource' | 'getLayer' | 'setLayoutProperty'>): void {
  // Keyed by tile, not square: past CARTO's maxzoom one square is several overscaled tiles.
  const held = new Set<string>();
  let shown = false;
  const mark = (e: TileEvent, landed: boolean) => {
    const id = e.sourceId === CARTO_SOURCE ? e.tile?.tileID : undefined;
    if (!id?.canonical) return;
    const { z, x, y } = id.canonical;
    const zoom = id.overscaledZ ?? z;
    const key = `${zoom}/${z}/${x}/${y}`;
    if (landed === held.has(key)) return;
    // A diff, so MapLibre re-tiles only what the change touches (maplibre-gl-dev.mjs:3731, :3988).
    const squares = map.getSource<GeoJSONSource>(CARTO_SQUARES);
    if (!landed) {
      held.delete(key);
      squares?.updateData({ remove: [key] });
      return;
    }
    held.add(key);
    squares?.updateData({ add: [tileSquare(key, zoom, z, x, y)] });
    if (!shown && map.getLayer(CARTO_LAND)) {
      map.setLayoutProperty(CARTO_LAND, 'visibility', 'visible');
      shown = true;
    }
  };
  map.on('sourcedata', (e) => mark(e as TileEvent, Boolean((e as TileEvent).tile?.latestFeatureIndex)));
  // A listener stops MapLibre printing errors itself, so this one prints them all.
  map.on('error', (e: ErrorEvent) => {
    console.error(e.error);
    mark(e as unknown as TileEvent, false);
  });
}

/** Puts a look of the table on the base map that is drawn now: colours only, never the style again. */
export function wearBasemap(map: Pick<MapLibreMap, 'getLayer' | 'setPaintProperty'>, search: string, worn: WornLook): void {
  for (const layer of basemapStyle(search, '').layers as AnyLayer[]) {
    if (!map.getLayer(layer.id)) continue;
    for (const [key, colour] of Object.entries(wornPaint(layer, worn))) map.setPaintProperty(layer.id, key as 'fill-color', colour);
  }
}

/** The style the page starts with, read from the page's own address. */
export function basemapStyle(search: string, origin: string): StyleSpecification {
  return composeBasemap(cartoCopy as unknown as StyleSpecification, { network: basemapNetwork(search), origin, worn: lookFromAddress(search).worn });
}

import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { BASEMAP_FLOOR } from './basemap';
import { channels, LOOKS, mix, type WornLook } from './look';

/**
 * THE MOUNTAINS FROM FAR AWAY. The raised ground starts at zoom 10 (map-terrain.ts), so who asked for the
 * mountains on the whole earth, or over one country, saw the same flat land as before. This tints the land
 * by its height at every zoom, in the colours of the page's look. Low land and the sea keep theirs.
 */
export const RELIEF_SOURCE = 'bm-relief-dem';
/** The tint below the base map's own lakes, borders and names, and the one for CARTO's map from its floor on. */
export const RELIEF_LAYERS = ['bm-relief', 'bm-relief-near'] as const;
/** What each stands under: the first of the names that lie over the bare land. */
const UNDER = ['bm-lakes', 'waterway'] as const;

const clear = (hex: string) => `rgba(${channels(hex).join(',')},0)`;

/**
 * Metres above the sea, and the land's colour there: towards the border's, and from there towards the ink's.
 * On paper the border is the pencil's own strong line, so the heights are lighter strokes of it.
 */
export function reliefColour(worn?: WornLook): ExpressionSpecification {
  const { land, border, ink, paper } = worn ?? LOOKS.dark;
  const [foot, hill, range, peak] = paper
    ? [0.1, 0.24, 0.42, 0.62].map((share) => mix(land, ink, share))
    : [mix(land, border, 0.35), mix(land, border, 0.85), mix(border, ink, 0.35), mix(border, ink, 0.75)];
  return ['interpolate', ['linear'], ['elevation'], 200, clear(land), 700, foot, 1800, hill, 3500, range, 6000, peak];
}

type ReliefMap = Pick<MapLibreMap, 'getSource' | 'addSource' | 'getLayer' | 'addLayer' | 'setLayoutProperty' | 'setPaintProperty'>;

/** Shows or hides the tint, in the colours of the look that the page wears now. Nothing is loaded before he asks for it. */
export function showRelief(map: ReliefMap, on: boolean, network: boolean, worn?: WornLook): void {
  if (on && !map.getSource(RELIEF_SOURCE)) {
    // 512: one step fewer than the raised ground asks for, for a tint needs no finer land than the eye sees.
    map.addSource(RELIEF_SOURCE, { type: 'raster-dem', tiles: ['osiris-dem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 512, maxzoom: 10 });
    RELIEF_LAYERS.forEach((id, near) => {
      if (near && !network) return;
      const zooms = near ? { minzoom: BASEMAP_FLOOR } : network ? { maxzoom: BASEMAP_FLOOR } : {};
      map.addLayer({ id, type: 'color-relief', source: RELIEF_SOURCE, ...zooms, paint: { 'color-relief-color': reliefColour(worn) } } as LayerSpecification, map.getLayer(UNDER[near]) ? UNDER[near] : undefined);
    });
  }
  for (const id of RELIEF_LAYERS) {
    if (!map.getLayer(id)) continue;
    map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    if (on) map.setPaintProperty(id, 'color-relief-color', reliefColour(worn));
  }
}

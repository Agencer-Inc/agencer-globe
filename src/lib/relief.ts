import type { ExpressionSpecification, LayerSpecification, Map as MapLibreMap } from 'maplibre-gl';
import { BASEMAP_FLOOR } from './basemap';
import { channels, LOOKS, mix, onLight, type WornLook } from './look';

/**
 * THE MOUNTAINS FROM FAR AWAY. The raised ground starts at zoom 10 (map-terrain.ts), so who asked for the
 * mountains on the whole earth, or over one country, saw the same flat land as before. This tints the land
 * by its height at every zoom, in the colours of the page's look. Low land and the sea keep theirs.
 *
 * NEAR ENOUGH TO SEE ONE MOUNTAIN all the land is high, and the tint is one dark mass. There light and shade
 * draw its form in its stead: the slopes to the north-west stand in the light, the others in the shade.
 */
export const RELIEF_SOURCE = 'bm-relief-dem';
/** The tint below the base map's own lakes, borders and names, and the one for CARTO's map from its floor on. */
export const RELIEF_LAYERS = ['bm-relief', 'bm-relief-near'] as const;
/** The light and the shade on the slopes, over the tint. */
export const SHADE_LAYER = 'bm-shade';
/** From the first of these zooms to the second the tint goes and the light and shade come. */
export const NEAR = [8, 10] as const;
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

/** The lit side of a slope and its shaded side, made of the land's own colour in this look: one is lighter than the land, one darker. */
export function slopeColours(worn?: WornLook): { lit: string; shaded: string; steep: string } {
  const { land, border, ink, paper } = worn ?? LOOKS.dark;
  if (!onLight(worn?.name ?? 'dark')) return { lit: mix(land, ink, 0.45), shaded: mix(land, '#000000', 0.7), steep: land };
  return paper ? { lit: land, shaded: mix(land, ink, 0.55), steep: land } : { lit: mix(land, '#ffffff', 0.5), shaded: mix(border, ink, 0.35), steep: border };
}
const slopePaint = (worn?: WornLook) => {
  const { lit, shaded, steep } = slopeColours(worn);
  return { 'hillshade-highlight-color': lit, 'hillshade-shadow-color': shaded, 'hillshade-accent-color': steep };
};

type ReliefMap = Pick<MapLibreMap, 'getSource' | 'addSource' | 'getLayer' | 'addLayer' | 'setLayoutProperty' | 'setPaintProperty'>;

/** How strong the light and shade are: more, and the steep land of a high range is all light and all shade. */
const SLOPE_LIGHT = 0.32;
const between = (far: number, near: number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], NEAR[0], far, NEAR[1], near];

/** Shows or hides the tint and the light on the slopes, in the colours of the look that the page wears now. Nothing is loaded before he asks for it. */
export function showRelief(map: ReliefMap, on: boolean, network: boolean, worn?: WornLook): void {
  const under = (near: number) => (map.getLayer(UNDER[near]!) ? UNDER[near] : undefined);
  if (on && !map.getSource(RELIEF_SOURCE)) {
    // 512: one step fewer than the raised ground asks for, for a tint needs no finer land than the eye sees.
    map.addSource(RELIEF_SOURCE, { type: 'raster-dem', tiles: ['osiris-dem://{z}/{x}/{y}'], encoding: 'terrarium', tileSize: 512, maxzoom: 10 });
    RELIEF_LAYERS.forEach((id, near) => {
      if (near && !network) return;
      const zooms = near ? { minzoom: BASEMAP_FLOOR } : network ? { maxzoom: BASEMAP_FLOOR } : {};
      map.addLayer({ id, type: 'color-relief', source: RELIEF_SOURCE, ...zooms, paint: { 'color-relief-color': reliefColour(worn), 'color-relief-opacity': between(1, 0) } } as LayerSpecification, under(near));
    });
    map.addLayer({ id: SHADE_LAYER, type: 'hillshade', source: RELIEF_SOURCE, minzoom: NEAR[0], paint: { ...slopePaint(worn), 'hillshade-exaggeration': between(0, SLOPE_LIGHT), 'hillshade-illumination-anchor': 'map' } } as LayerSpecification, under(network ? 1 : 0));
  }
  if (map.getLayer(SHADE_LAYER)) {
    map.setLayoutProperty(SHADE_LAYER, 'visibility', on ? 'visible' : 'none');
    if (on) for (const [name, colour] of Object.entries(slopePaint(worn))) map.setPaintProperty(SHADE_LAYER, name as 'hillshade-shadow-color', colour);
  }
  for (const id of RELIEF_LAYERS) {
    if (!map.getLayer(id)) continue;
    map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    if (on) map.setPaintProperty(id, 'color-relief-color', reliefColour(worn));
  }
}

import type { ExpressionSpecification } from 'maplibre-gl';
import { mix, type WornLook } from './look';

/** Below this zoom CARTO's tiles are drawn without a building's height, so there is nothing to raise. */
export const BUILDINGS_FROM = 14.5;
/** As close as a street with its houses: they stand at their whole height from 15.5 on. */
const STREET = 15.6;
/** From here on the view is one town, and its middle is the town's. Farther up, the middle of the view can be a sea. */
const ONE_TOWN = 8;

/** How close the camera goes for the buildings of the town in view: undefined where the view is no town. */
export function closeEnough(zoom: number): number | undefined {
  return zoom < ONE_TOWN ? undefined : Math.max(zoom, STREET);
}

/** A building's colour by its height in metres: the page's own five without a look, else the look's border, up to its rim. */
export function buildingColour(worn?: WornLook): ExpressionSpecification {
  const [low, house, block, tower, top] = worn
    ? [mix(worn.land, worn.border, 0.55), mix(worn.land, worn.border, 0.75), worn.border, mix(worn.border, worn.ink, 0.22), mix(worn.border, worn.ink, 0.45)]
    : ['#1a1a2e', '#16213e', '#0f3460', '#533483', '#e94560'];
  return ['interpolate', ['linear'], ['get', 'render_height'], 0, low, 20, house, 50, block, 120, tower, 300, top];
}

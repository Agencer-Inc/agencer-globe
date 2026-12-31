/**
 * WHAT STANDS UP FROM THE GROUND IS SEEN FROM THE SIDE.
 *
 * Buildings are drawn from close alone. He asks for them by their name, over a town, and the camera stood as high as the
 * whole town needs: he saw streets. So it goes down to the middle of that town, once for each order. Raised mountains look
 * flat from straight above, so where the ground is raised the camera sees them from the side. When both are off it stands
 * upright again, and as high as before it went down.
 */

import type { Map } from 'maplibre-gl';
import { closeEnough } from './buildings';
import { TERRAIN_MIN_ZOOM } from './map-terrain';

/** The camera's tilt for raised mountains: the most that raised ground allows (map-terrain.ts). */
export const FROM_THE_SIDE = 60;
const OVER_HOUSES = 55;

/** The camera order that the last tilt was made for, and how high the camera stood where it went down for it. */
export interface Tilt { readonly order: number; readonly from?: number }
export interface Stands {
  readonly houses: boolean;
  readonly mountains: boolean;
  /** When the map got its last camera order (page.tsx: flyToLocation or fitBounds). */
  readonly order: number;
}

/** Tilts the camera for what stands now, behind a move that still runs. The answer takes that back, as an effect does. */
export function seeFromTheSide(
  map: Pick<Map, 'getZoom' | 'getPitch' | 'isMoving' | 'easeTo' | 'once' | 'off'>, { houses, mountains, order }: Stands, last: { current: Tilt | null },
): (() => void) | undefined {
  if (!houses && !mountains) {
    const was = last.current;
    last.current = null;
    // An order that names the next place brings its own camera, upright: one more move here would stop it on its way.
    if (was?.order === order) map.easeTo({ pitch: 0, ...(was.from === undefined ? {} : { zoom: Math.min(map.getZoom(), was.from) }), duration: 900 });
    return undefined;
  }
  const tilt = () => {
    const zoom = map.getZoom(), to = houses ? closeEnough(zoom) : zoom >= TERRAIN_MIN_ZOOM ? zoom : undefined;
    // A whole land, or the whole earth: nothing stands up there, and it is seen from above.
    const pitch = to === undefined ? 0 : houses ? OVER_HOUSES : FROM_THE_SIDE, goesDown = to !== undefined && to > zoom;
    last.current = { order, ...(goesDown ? { from: zoom } : {}) };
    if (goesDown || Math.abs(pitch - map.getPitch()) > 1) map.easeTo({ zoom: to ?? zoom, pitch, duration: goesDown ? 2600 : 900 });
  };
  if (!map.isMoving()) {
    tilt();
    return undefined;
  }
  map.once('moveend', tilt);
  return () => { map.off('moveend', tilt); };
}

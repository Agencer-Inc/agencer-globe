import type { CSSProperties } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

type Sky = NonNullable<Parameters<MapLibreMap['setSky']>[0]>;

/**
 * How the page looks, read from `?look=` in its address. With no look, an
 * empty one or one it does not know, the page is the default globe.
 */
export type Look = {
  /** Handed to map.setSky, a fresh object each read: the map keeps the one it is given. */
  sky: Sky;
  /** The tilt the globe eases to on its first setup. */
  restingPitch: number;
  /** The tilt the globe eases to coming back from the flat map, written for the page's 3D switch. */
  returnPitch: number;
  /** <main>'s own style; undefined keeps the stylesheet's. */
  pageStyle: CSSProperties | undefined;
  /** The chrome toggle's keep mark; undefined lets the chrome switch hide it too. */
  toggleKeep: true | undefined;
};

/** The default look, written for the globe app's own page in a browser window. */
const defaultLook = (): Look => ({
  sky: {
    'sky-color': '#04040A',
    'sky-horizon-blend': 0.5,
    'horizon-color': '#0a0a1a',
    'horizon-fog-blend': 0.3,
    'fog-color': '#04040A',
    'fog-ground-blend': 0.9,
  },
  restingPitch: 0,
  returnPitch: 20,
  pageStyle: undefined,
  toggleKeep: true,
});

/**
 * The hologram look, written for the hologram tube, where black shows as
 * nothing: only the earth, flat on, on pure black with no glow around it.
 */
const hologramLook = (): Look => ({
  sky: {
    'sky-color': '#000000',
    'horizon-color': '#000000',
    'fog-color': '#000000',
    'atmosphere-blend': 0,
  },
  restingPitch: 0,
  returnPitch: 0,
  pageStyle: { background: '#000' },
  toggleKeep: undefined,
});

export function lookFromAddress(search: string): Look {
  return new URLSearchParams(search).get('look') === 'hologram' ? hologramLook() : defaultLook();
}

import type { CSSProperties } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';

type Sky = NonNullable<Parameters<MapLibreMap['setSky']>[0]>;

/** The app's own names for its looks. `hologram` is not one of them: it is a page of its own. */
export type LookName = 'blue' | 'white' | 'dark' | 'wmono' | 'dmono' | 'wpaper' | 'dpaper';

/** One look's colours, each `#rrggbb`. */
export type LookRow = {
  sea: string;
  land: string;
  border: string;
  coast: string;
  /** The light along the globe's edge; on paper the pencil line round it. */
  rim: string;
  /** A place someone marked. */
  dot: string;
  /** The page round the globe, when the address or the verb names none. */
  ground: string;
  /** The names on the map. */
  ink: string;
  /** Drawn with a pencil: no light, no shadow. */
  paper?: true;
};

/**
 * THE TABLE OF THE LOOKS, the only one. The colours are those of the globe in
 * the orb, look for look, so the two globes are one (Row N1, fg's word of Dec 29
 * 2026: "just like the one shown in the orb").
 */
export const LOOKS: Readonly<Record<LookName, LookRow>> = {
  blue: { sea: '#0C1838', land: '#1D3068', border: '#4A66B4', coast: '#3B57A6', rim: '#6E9BFF', dot: '#7FE3B0', ground: '#14306B', ink: '#F6F8FF' },
  white: { sea: '#D3DEE9', land: '#FBFBF9', border: '#B4BECB', coast: '#A9B6C5', rim: '#FFFFFF', dot: '#17804F', ground: '#D3DAE6', ink: '#15181E' },
  dark: { sea: '#17191C', land: '#292B2F', border: '#54575E', coast: '#44474E', rim: '#9AA3B5', dot: '#7FE3B0', ground: '#1B1B1F', ink: '#F4F4F6' },
  wmono: { sea: '#DBDBDD', land: '#FCFCFC', border: '#B9B9BD', coast: '#A9A9AD', rim: '#FFFFFF', dot: '#111113', ground: '#CFCFD3', ink: '#0E0E10' },
  dmono: { sea: '#0B0B0C', land: '#232325', border: '#555558', coast: '#434346', rim: '#8E8E92', dot: '#FFFFFF', ground: '#000000', ink: '#FAFAFA' },
  wpaper: { sea: '#F3F0E7', land: '#F3F0E7', border: '#35322D', coast: '#35322D', rim: '#35322D', dot: '#2B2925', ground: '#F3F0E7', ink: '#2B2925', paper: true },
  dpaper: { sea: '#1D1C1A', land: '#1D1C1A', border: '#CFC9BB', coast: '#CFC9BB', rim: '#CFC9BB', dot: '#D3CDBF', ground: '#1D1C1A', ink: '#D3CDBF', paper: true },
};

/** A look of the table with the ground it stands on now. */
export type WornLook = LookRow & { name: LookName };

export function isLookName(value: unknown): value is LookName {
  return typeof value === 'string' && Object.hasOwn(LOOKS, value);
}

export function isGround(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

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
  /** The row of the table the globe wears; absent on the default page and the hologram. */
  worn?: WornLook;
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

/**
 * One of the table's looks, written for the Mac app's reading room: the sky and
 * the page are the one ground the globe stands on, so no box shows round it.
 * MapLibre's own glow is off; the globe's edge is lib/globe-edge.ts.
 */
export function wearing(name: LookName, ground?: string): Look {
  const worn: WornLook = { ...LOOKS[name], name, ...(ground ? { ground } : {}) };
  return {
    sky: {
      'sky-color': worn.ground,
      'horizon-color': worn.ground,
      'fog-color': worn.ground,
      'atmosphere-blend': 0,
    },
    restingPitch: 0,
    returnPitch: 0,
    pageStyle: { background: worn.ground },
    toggleKeep: true,
    worn,
  };
}

export function lookFromAddress(search: string): Look {
  const params = new URLSearchParams(search);
  const name = params.get('look');
  if (name === 'hologram') return hologramLook();
  const ground = params.get('ground');
  if (isLookName(name)) return wearing(name, isGround(ground) ? ground : undefined);
  return defaultLook();
}

/**
 * True when the page's address says `?menus=none`: only the globe, with no
 * panel, button, bar or legend and no way to call one up. Any other value, and
 * none, is the page with its menus.
 */
export function menusOff(search: string): boolean {
  return new URLSearchParams(search).get('menus') === 'none';
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** `a` with `share` (0..1) of `b` mixed in, both `#rrggbb`. */
export function mix(a: string, b: string, share: number): string {
  const to = channels(b);
  return '#' + channels(a).map((v, i) => Math.round(v + (to[i] - v) * share).toString(16).padStart(2, '0')).join('');
}

/**
 * Run in the page's head, before the first paint: the page is served one and the
 * same for every address, so without it a white look opens with a black flash
 * until React has read the address, and a page without menus shows its one
 * button. It does nothing when the address names no look of the table and does
 * not take the menus away.
 */
export const EARLY_LOOK = `(() => {
  const grounds = ${JSON.stringify(Object.fromEntries(Object.entries(LOOKS).map(([name, row]) => [name, row.ground])))};
  const q = new URLSearchParams(location.search), look = q.get('look'), ground = q.get('ground'), page = document.documentElement;
  if (q.get('menus') === 'none') page.dataset.menus = 'none';
  if (!Object.hasOwn(grounds, look)) return;
  page.dataset.look = look;
  page.style.setProperty('--look-ground', /^#[0-9a-f]{6}$/i.test(ground) ? ground : grounds[look]);
})()`;

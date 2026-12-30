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
  /** On a light ground: each colour of a data layer that cannot be seen there, with the darker one in its place. */
  data?: Readonly<Record<string, string>>;
};

/**
 * The darker values of the data layers, the same for every light look: the same
 * hue, dark enough to stand out from the sea and the land (3 to 1 or more). A
 * colour that can be seen there already is not in it. The one light value is the
 * night, which is a shade on the globe and not a mark.
 */
const DATA_ON_LIGHT: Readonly<Record<string, string>> = {
  '#000022': '#93979D',
  '#ffffff': '#565C68', '#fff': '#565C68', '#eceff1': '#5E7280', '#b0bec5': '#5D747F', '#9e9e9e': '#707070', '#9b978e': '#747066', '#78909c': '#5D747F', '#bcaaa4': '#846A61',
  '#00e5ff': '#007A99', '#26c6da': '#177B88', '#4dd0e1': '#177B88', '#80deea': '#167B88', '#b2ebf2': '#177A87', '#00bcd4': '#047C8C', '#26a69a': '#1C7C73',
  '#87ceeb': '#1A789E', '#29b6f6': '#0777AA', '#40c4ff': '#0476A9', '#b3e5fc': '#0776A9', '#e1f5fe': '#0677AA', '#448aff': '#0D65F9', '#4285f4': '#1467F1', '#2979ff': '#0C64F9',
  '#7986cb': '#5A6ABF', '#9fa8da': '#5B6AC0', '#c5cae9': '#5A68C0', '#b39ddb': '#805CC3', '#e040fb': '#BD06DC', '#ff00ff': '#C705C7', '#ec407a': '#D91658', '#f48fb1': '#DA1557',
  '#00e676': '#17804F', '#00ff88': '#17804F', '#90ee90': '#148214', '#39ff14': '#178103', '#76ff03': '#3C7F03', '#8bc34a': '#547A28',
  '#ffd700': '#816E03', '#ffd54f': '#8B6B04', '#d4af37': '#866D1D', '#ffb300': '#936804', '#ffab00': '#956504', '#f9a825': '#9D6204', '#ffa726': '#A16204', '#ff9500': '#A26004', '#ff9800': '#9F6004',
  '#e65100': '#C24805', '#ff6d00': '#B85105', '#ff6b00': '#BA5105', '#ff8a65': '#D03605',
  '#ff0000': '#D00000', '#ff3d3d': '#D50A0A', '#ff3b30': '#D50A0A', '#ff3d57': '#D5062A', '#ff1744': '#D5062A', '#ff6b6b': '#D50A0A',
  // The dark casing under a route: it is the light line round it here.
  '#001014': '#FFFFFF',
};

/**
 * THE TABLE OF THE LOOKS, the only one. The colours are those of the globe in
 * the orb, look for look, so the two globes are one (Row N1, fg's word of Dec 29
 * 2026: "just like the one shown in the orb").
 */
export const LOOKS: Readonly<Record<LookName, LookRow>> = {
  blue: { sea: '#0C1838', land: '#1D3068', border: '#4A66B4', coast: '#3B57A6', rim: '#6E9BFF', dot: '#7FE3B0', ground: '#14306B', ink: '#F6F8FF' },
  white: { sea: '#D3DEE9', land: '#FBFBF9', border: '#B4BECB', coast: '#A9B6C5', rim: '#FFFFFF', dot: '#17804F', ground: '#D3DAE6', ink: '#15181E', data: DATA_ON_LIGHT },
  dark: { sea: '#17191C', land: '#292B2F', border: '#54575E', coast: '#44474E', rim: '#9AA3B5', dot: '#7FE3B0', ground: '#1B1B1F', ink: '#F4F4F6' },
  wmono: { sea: '#DBDBDD', land: '#FCFCFC', border: '#B9B9BD', coast: '#A9A9AD', rim: '#FFFFFF', dot: '#111113', ground: '#CFCFD3', ink: '#0E0E10', data: DATA_ON_LIGHT },
  dmono: { sea: '#0B0B0C', land: '#232325', border: '#555558', coast: '#434346', rim: '#8E8E92', dot: '#FFFFFF', ground: '#000000', ink: '#FAFAFA' },
  wpaper: { sea: '#F3F0E7', land: '#F3F0E7', border: '#35322D', coast: '#35322D', rim: '#35322D', dot: '#2B2925', ground: '#F3F0E7', ink: '#2B2925', paper: true, data: DATA_ON_LIGHT },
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

/** `#rrggbb` as its three channels, 0 to 255, and back. */
export const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** `a` with `share` (0..1) of `b` mixed in, both `#rrggbb`. */
export function mix(a: string, b: string, share: number): string {
  const to = channels(b);
  return toHex(channels(a).map((v, i) => v + (to[i] - v) * share));
}

const brightness = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How far two colours stand apart, as WCAG reckons it: 1 to 21. */
export function contrast(a: string, b: string): number {
  const [dim, bright] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (bright + 0.05) / (dim + 0.05);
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

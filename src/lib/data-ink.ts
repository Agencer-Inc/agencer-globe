import type { Map as MapLibreMap } from 'maplibre-gl';
import { channels, contrast, mix, onLight, seenOn, toHex, type WornLook } from './look';
import { RELIEF_LAYERS, SHADE_LAYER } from './relief';

type Paint = Record<string, unknown>;
type DataMap = Pick<MapLibreMap, 'addLayer' | 'setPaintProperty' | 'getLayer'>;

const isColour = (key: string) => key.endsWith('-color');

/** Layers that take a colour of the look itself in every look, by paint key: the column of the table. */
const OF_THE_LOOK: Record<string, Record<string, 'dot' | 'land' | 'ink'>> = {
  'dropped-pins-dot': { 'circle-color': 'dot', 'circle-stroke-color': 'land' },
  'dropped-pins-label': { 'text-color': 'ink', 'text-halo-color': 'land' },
  'cctv-glow': { 'circle-color': 'land' },
  // The page draws the lines of the attacks and those between the spots of malware in black: on a dark globe nobody saw them.
  'cyber-arcs-atmo': { 'line-color': 'ink' }, 'cyber-arcs-glow': { 'line-color': 'ink' }, 'cyber-arcs-core': { 'line-color': 'ink' }, 'cyber-arcs-flow': { 'line-color': 'ink' },
  'cyber-impacts': { 'circle-color': 'ink' }, 'cyber-heads': { 'circle-color': 'ink', 'circle-stroke-color': 'land' }, 'cyber-labels': { 'text-color': 'ink', 'text-halo-color': 'land' },
  'network-mesh-atmo': { 'line-color': 'ink' }, 'network-mesh-glow': { 'line-color': 'ink' }, 'network-mesh-core': { 'line-color': 'ink' },
};

/** The mountains are land, not data: their colours are made of the look's own already (relief.ts), and stay as written. */
const LAND: readonly string[] = [...RELIEF_LAYERS, SHADE_LAYER];

/** One data colour as it is drawn in the look worn now; itself on a dark look of the table, and with no look. In a colour of his own, one that no table holds is reckoned here. */
export function dataInk(colour: string, worn: WornLook | undefined): string {
  const known = worn?.data?.[colour.toLowerCase()];
  return known ?? (worn?.own && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colour) ? seenOn(colour, worn, onLight(worn.name)) : colour);
}

/** The dark ring round a dot, which parts it from a dark globe; on a light one the land does that. */
function isDarkRing(value: unknown): boolean {
  if (typeof value !== 'string' || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return false;
  const hex = value.length === 4 ? value.replace(/[0-9a-f]/gi, '$&$&') : value;
  return [1, 3, 5].every((i) => parseInt(hex.slice(i, i + 2), 16) < 0x50);
}

/** Every colour inside a paint value, looked up in the table; one that comes with the row is looked up by the map itself. */
function darker(value: unknown, worn: WornLook): unknown {
  if (typeof value === 'string') return dataInk(value, worn);
  if (!Array.isArray(value)) return value;
  if (value[0] === 'get' && value[1] === 'color') {
    return ['match', ['downcase', ['to-string', value]], ...Object.entries(worn.data ?? {}).flat(), value];
  }
  return value.map((part) => darker(part, worn));
}

function dressed(id: string, key: string, value: unknown, worn: WornLook | undefined): unknown {
  if (!worn || !isColour(key) || LAND.includes(id)) return value;
  const own = OF_THE_LOOK[id]?.[key];
  if (own) return worn[own];
  if (!worn.data) return value;
  if (onLight(worn.name) && (key === 'text-halo-color' || (key.endsWith('stroke-color') && isDarkRing(value)))) return worn.land;
  return darker(value, worn);
}

/** The dark glass every popup is written on, in its own style strings (OsirisMap.tsx). */
const DARK_GLASS = '12,14,26';
/** How far a popup's words stand out from the light glass: enough to be read on a box of their own tint too. */
const WORD_CONTRAST = 6;

/** The same hue with its lightness turned over: pale becomes dark, dark becomes pale. */
const turned = (rgb: number[]) => rgb.map((v) => v + 255 - Math.max(...rgb) - Math.min(...rgb));

/** A popup's own style string, written for dark glass, as it reads on glass of a light look's land. */
function onLightGlass(style: string, worn: WornLook): string {
  const ink = (hex: string) => {
    const full = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
    const pale = toHex(turned(channels(full)));
    let shown = pale;
    for (let dark = 0.05; contrast(shown, worn.land) < WORD_CONTRAST; dark += 0.05) shown = mix(pale, '#000000', dark);
    return shown;
  };
  return style
    // Two digits more are how much of the colour is seen: they stay.
    .replace(/#(?:[0-9a-f]{6}|[0-9a-f]{3})(?=(?:[0-9a-f]{2})?\b)/gi, ink)
    .replace(/rgba\((\d+),(\d+),(\d+)/g, (_, ...rgb: string[]) => {
      const written = rgb.slice(0, 3);
      return `rgba(${written.join() === DARK_GLASS ? channels(worn.land) : turned(written.map(Number))}`;
    })
    // Words at part strength read on dark glass only.
    .replace(/opacity:0\.6;/g, '');
}

/**
 * Lays the look on an open popup: light glass with dark words on a light look, as
 * it was written on any other. What was written is kept on each element, so it can
 * be called again when the popup fills up or the look changes. The generic popup
 * (layer-popup.ts) has no style strings; globals.css dresses that one.
 */
export function dressPopup(popup: Element | undefined, worn: WornLook | undefined): void {
  if (!popup || !worn) return;
  for (const el of popup.querySelectorAll<HTMLElement>('.maplibregl-popup-content [style]')) {
    const written = (el.dataset.written ??= el.getAttribute('style')!);
    el.setAttribute('style', onLight(worn.name) ? onLightGlass(written, worn) : written);
  }
}

/**
 * Lays the look's colours on every data layer, at the one place all of them pass:
 * the map's own addLayer and setPaintProperty. The page goes on writing the
 * colours of its dark globe, now, later and frame by frame; they are kept as
 * written, so the next look starts from them. The base map comes with the style,
 * not through addLayer, so it is not touched here. Call once, on a new map; with
 * no look it hands everything on as it is.
 */
export function dressData(map: DataMap, start: WornLook | undefined): { wear(worn: WornLook): void } {
  let worn = start;
  const written = new Map<string, Paint>();
  const add = map.addLayer.bind(map);
  const set = map.setPaintProperty.bind(map) as (id: string, key: string, value: unknown, options?: unknown) => MapLibreMap;

  map.addLayer = (layer, beforeId) => {
    const own = OF_THE_LOOK[layer.id], given = 'paint' in layer ? (layer.paint as Paint | undefined) : undefined;
    if (!given) return add(layer, beforeId);
    // A key of the table that the page leaves out would be the engine's black.
    const paint: Paint = { ...own, ...given };
    written.set(layer.id, Object.fromEntries(Object.entries(paint).filter(([key]) => isColour(key))));
    if (!worn) return add(layer, beforeId);
    const now = Object.fromEntries(Object.entries(paint).map(([key, value]) => [key, dressed(layer.id, key, value, worn)]));
    return add({ ...layer, paint: now } as typeof layer, beforeId);
  };

  map.setPaintProperty = ((id: string, key: string, value: unknown, options?: unknown) => {
    const paint = written.get(id);
    if (!paint || !isColour(key)) return set(id, key, value, options);
    paint[key] = value;
    return set(id, key, dressed(id, key, value, worn), options);
  }) as MapLibreMap['setPaintProperty'];

  return {
    wear(next) {
      worn = next;
      for (const [id, paint] of written) {
        if (!map.getLayer(id)) written.delete(id);
        else for (const [key, value] of Object.entries(paint)) set(id, key, dressed(id, key, value, worn));
      }
    },
  };
}

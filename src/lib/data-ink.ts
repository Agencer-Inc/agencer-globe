import type { Map as MapLibreMap } from 'maplibre-gl';
import type { WornLook } from './look';

type Paint = Record<string, unknown>;
type DataMap = Pick<MapLibreMap, 'addLayer' | 'setPaintProperty' | 'getLayer'>;

const isColour = (key: string) => key.endsWith('-color');

/** Layers that take a colour of the look itself in every look, by paint key: the column of the table. */
const OF_THE_LOOK: Record<string, Record<string, 'dot' | 'land' | 'ink'>> = {
  'dropped-pins-dot': { 'circle-color': 'dot', 'circle-stroke-color': 'land' },
  'dropped-pins-label': { 'text-color': 'ink', 'text-halo-color': 'land' },
  'cctv-glow': { 'circle-color': 'land' },
};

/** One data colour as it is drawn in the look worn now; itself on a dark look, and with no look. */
export function dataInk(colour: string, worn: WornLook | undefined): string {
  return worn?.data?.[colour.toLowerCase()] ?? colour;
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
  if (!worn || !isColour(key)) return value;
  const own = OF_THE_LOOK[id]?.[key];
  if (own) return worn[own];
  if (!worn.data) return value;
  if (key === 'text-halo-color' || (key.endsWith('stroke-color') && isDarkRing(value))) return worn.land;
  return darker(value, worn);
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
    const paint = 'paint' in layer ? (layer.paint as Paint | undefined) : undefined;
    if (!paint) return add(layer, beforeId);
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

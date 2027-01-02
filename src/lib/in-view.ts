/**
 * WHAT OF EACH LAYER STANDS IN VIEW.
 *
 * A layer that is on while nothing of it is in view looks like a globe that did
 * not hear: "Show me earthquakes over Paris." brings Paris, and an empty map.
 * So the pane counts the rows that it DRAWS inside the box where its camera
 * stands, or where the camera is on its way to, and tells the count with its
 * view. Whoever speaks for the globe can then say that there is none, and go to
 * the nearest one: the page holds the rows, so it tells that spot as well.
 *
 * A LAYER THAT IS NOT KNOWN IS LEFT OUT, NEVER 0. Its rows have not come yet; or
 * they come bit by bit, and a first empty bit is no answer; or its question is
 * still out (a probe layer); or its drawing has no one spot (cables, arcs, the
 * night, the ground, a satellite on its way). No answer yet and nothing there
 * are two facts, and only the second one may be said.
 *
 * PURE ON PURPOSE, like pane-state.ts: page.tsx hands in what it holds.
 */

import { OSIRIS_LAYERS, genericLayers } from './layers-catalog';

export interface Box { west: number; south: number; east: number; north: number }
export interface Aim { lat: number; lng: number; zoom: number }
export interface Size { width: number; height: number }
/** A row that stands out of view, and how far from the middle of the view. */
export interface Nearest { lat: number; lng: number; km: number }

/** The last camera order that the page took (page.tsx: flyToLocation or fitBounds). */
export type CameraOrder =
  | { ts: number; lat: number; lng: number; zoom?: number }
  | { ts: number; bbox: readonly [number, number, number, number]; padding: number; maxZoom: number };

export interface InView extends Aim {
  /** Layer id -> how many of its drawn rows stand in view. A layer that is not known is not here. */
  rows: Record<string, number>;
  /** The layers whose rows are still on their way: who asks may wait for these a moment, and for no other. */
  coming: string[];
  /** Layer id -> its nearest row, where none of its rows stands in view and it has some elsewhere. */
  nearest?: Record<string, Nearest>;
}

/** From here on each plane is drawn. From further away one of ten is: the whole sky at once is a carpet. */
export const EACH_PLANE_FROM = 5;
/** One of how many is drawn from far away. A plane's row carries its turn as `nth`. */
export const ONE_OF: Readonly<Record<string, number>> = { flights: 10, private: 2, jets: 2 };

/** Nearer than this the map shows a part of the earth; further away it is the whole ball, and each row counts. */
export const PART_OF_THE_EARTH_FROM = 3;
/** An order's camera is under way this long at most: the map's longest flight is 2000 ms (OsirisMap.tsx, Fly-to). */
export const UNDER_WAY_MS = 2_600;

/** What OsirisMap.tsx draws for a layer that it paints by hand. A row of the catalogue with a paint of its own names its rows there. */
const BY_HAND: Readonly<Record<string, readonly string[]>> = {
  flights: ['commercial_flights'], private: ['private_flights'], jets: ['private_jets'], military: ['military_flights'],
  maritime: ['maritime_ports', 'maritime_chokepoints', 'maritime_ships'],
  earthquakes: ['earthquakes'], fires: ['fires'], weather: ['weather_events'], infrastructure: ['infrastructure'],
  cctv: ['cameras'], cctv_previews: ['cameras'], live_news: ['live_feeds'], global_incidents: ['gdelt'],
  gdelt_events: ['gdelt_events'], malware: ['malware_threats'],
};
/** Their rows come bit by bit: some in view is an answer, none is one only when all have come. */
const BIT_BY_BIT: Readonly<Record<string, true>> = { cctv: true, cctv_previews: true, malware: true };

const TILE = 512;
const MOST_LAT = 85.05;
/** A latitude as the flat map draws it, in radians, and back. */
const up = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + (Math.max(-MOST_LAT, Math.min(MOST_LAT, lat)) * Math.PI) / 360));
const down = (y: number): number => (Math.atan(Math.exp(y)) * 360) / Math.PI - 90;

/** The box that a camera shows on a window of this size. */
export function boxAt({ lat, lng, zoom }: Aim, { width, height }: Size): Box {
  const earth = TILE * 2 ** zoom, wide = (width / earth) * 180, tall = (height / earth) * Math.PI;
  return { west: lng - wide, east: lng + wide, south: down(up(lat) - tall), north: down(up(lat) + tall) };
}

/** Where the camera comes to stand when it frames a box: the middle, as near as the whole box allows. */
export function aimAt([west, south, east, north]: readonly [number, number, number, number], padding: number, maxZoom: number, { width, height }: Size): Aim {
  const across = east < west ? east + 360 - west : east - west, along = up(north) - up(south);
  const fits = (px: number, part: number): number => Math.log2(Math.max(1, px - 2 * padding) / TILE / part);
  const zoom = Math.max(0, Math.min(maxZoom, fits(width, across / 360), fits(height, along / (2 * Math.PI))));
  const middle = west + across / 2;
  return { lat: down((up(north) + up(south)) / 2), lng: middle > 180 ? middle - 360 : middle, zoom };
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inside = (row: { lat?: unknown; lng?: unknown } | null | undefined, box: Box): boolean =>
  isNumber(row?.lat) && isNumber(row?.lng) && row.lat >= box.south && row.lat <= box.north
  && ((((row.lng - box.west) % 360) + 360) % 360) <= box.east - box.west;

/** Where the map's rows of a layer lie in the page's data; none for a layer that is never counted. */
function keysOf(id: string): readonly string[] {
  const generic = genericLayers(OSIRIS_LAYERS).find(row => row.id === id);
  return generic ? (generic.probe ? [] : [generic.paint.dataKey]) : Object.hasOwn(BY_HAND, id) ? BY_HAND[id] : [];
}

/** Whether the page can say how many of a layer stand in view. The others have no one spot, or move on. */
export const isCounted = (id: string): boolean => keysOf(id).length > 0;
/** A layer that shows the answer to a question of his, and nothing without one. */
export const isQuestion = (id: string): boolean => genericLayers(OSIRIS_LAYERS).some(row => row.id === id && row.probe);

/** Where the drawn rows of these layers stand on the earth. */
export const spotsOf = (ids: readonly string[], data: Record<string, unknown>): { lat: number; lng: number }[] =>
  ids.flatMap(keysOf).flatMap(key => (Array.isArray(data[key]) ? data[key] as ({ lat?: unknown; lng?: unknown } | null)[] : []))
    .flatMap(row => (isNumber(row?.lat) && isNumber(row?.lng) ? [{ lat: row.lat, lng: row.lng }] : []));

const RAD = Math.PI / 180, EARTH_KM = 6371;
/** The row of a layer nearest to this place, over the ball of the earth; null where the layer has none. */
export function nearestOf(id: string, data: Record<string, unknown>, from: { lat: number; lng: number }): Nearest | null {
  let best: Nearest | null = null;
  for (const { lat, lng } of spotsOf([id], data)) {
    const a = Math.sin(((lat - from.lat) * RAD) / 2) ** 2 + Math.cos(from.lat * RAD) * Math.cos(lat * RAD) * Math.sin(((lng - from.lng) * RAD) / 2) ** 2;
    const km = 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
    if (best === null || km < best.km) best = { lat, lng, km };
  }
  return best;
}

/** Its rows come bit by bit, and more of them may still come. */
export const isHalfHere = (id: string, camerasAreIn: boolean): boolean => BIT_BY_BIT[id] === true && !(camerasAreIn && id !== 'malware');

/** How many drawn rows of each layer that is on stand in the box; with no box, on the whole earth. And the layers that are still on their way. */
export function rowsInView(active: Record<string, boolean>, data: Record<string, unknown>, zoom: number, box: Box | null, camerasAreIn: boolean): Pick<InView, 'rows' | 'coming'> {
  const rows: Record<string, number> = {}, coming: string[] = [];
  for (const id of Object.keys(active)) {
    const keys = active[id] ? keysOf(id) : [];
    if (keys.length === 0) continue;
    const come = keys.map(key => data[key]).filter((some): some is unknown[] => Array.isArray(some));
    const oneOf = zoom >= EACH_PLANE_FROM ? 1 : ONE_OF[id] ?? 1;
    const count = come.flat().filter((row, i) => i % oneOf === 0 && (box === null || inside(row as { lat?: unknown; lng?: unknown }, box))).length;
    if (come.length > 0 && (count > 0 || !isHalfHere(id, camerasAreIn))) rows[id] = count;
    else coming.push(id);
  }
  return { rows, coming };
}

/** What is in view now, or will be in a moment: the box of the last order while its camera is under way, and else the map's own. Null before the map has settled once. */
export function inViewNow(o: {
  active: Record<string, boolean>; data: Record<string, unknown>; camerasAreIn: boolean;
  order: CameraOrder | null; camera: (Aim & { bounds?: Box }) | null; size: Size; now: number;
}): InView | null {
  const due = o.order !== null && o.now - o.order.ts < UNDER_WAY_MS ? o.order : null;
  const aim = due === null ? null : 'bbox' in due ? aimAt(due.bbox, due.padding, due.maxZoom, o.size) : { lat: due.lat, lng: due.lng, zoom: due.zoom ?? o.camera?.zoom ?? 0 };
  const at = aim ?? o.camera;
  if (at === null) return null;
  const box = at.zoom < PART_OF_THE_EARTH_FROM ? null : aim === null && o.camera?.bounds ? o.camera.bounds : boxAt(at, o.size);
  const seen = rowsInView(o.active, o.data, at.zoom, box, o.camerasAreIn), nearest: Record<string, Nearest> = {};
  for (const id of Object.keys(seen.rows)) {
    const spot = seen.rows[id] === 0 ? nearestOf(id, o.data, at) : null;
    if (spot !== null) nearest[id] = spot;
  }
  return { lat: at.lat, lng: at.lng, zoom: at.zoom, ...seen, nearest };
}

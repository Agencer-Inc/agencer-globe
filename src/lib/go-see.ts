/**
 * WHERE THE CAMERA GOES FOR A THING THAT WAS ASKED FOR WITHOUT A PLACE.
 *
 * "Show me the buildings of San Francisco in 3D." brings the camera down to one street. "Show me the news channels."
 * comes next, and no channel stands in that street: the layer is on, and the map is empty. An order that turns a layer
 * on and brings no camera of its own says that the thing itself is to be seen, wherever it is. So the camera leaves its
 * place where next to nothing of the thing can be seen from there:
 *
 *   a layer with spots                 fewer than a few of them are in view     ──▶ up, to the whole earth, turned to
 *                                                                                   the side where most of them stand
 *   a thing as large as the earth      the view is a part of the earth          ──▶ up as well
 *   (cables, the night, satellites)
 *   the mountains                      the view is one country, or closer       ──▶ to the nearest high ground, so close
 *                                                                                   that it stands up (high-ground.ts)
 *
 * AN ORDER WITH A PLACE IS NEVER MOVED AWAY FROM HERE: "Show me earthquakes over Paris." stays over Paris, and "none
 * there" stays true. Who gave the order may go on to the nearest one with an order of its own (in-view.ts, nearest).
 * "Show me the mountains of Switzerland." alone goes on from the whole country down to its highest ground, as the houses
 * of a town do (stand-up.ts). A layer that has nothing on the whole earth moves nothing. And a hand on the map ends it:
 * the view is his.
 *
 * PURE ON PURPOSE, like in-view.ts: page.tsx hands in what it holds, and moves the camera.
 */

import type { Bbox } from './high-ground';
import { isCounted, isHalfHere, isQuestion, PART_OF_THE_EARTH_FROM, rowsInView, spotsOf, type InView } from './in-view';
import { TERRAIN_MIN_ZOOM } from './map-terrain';

/** The whole earth, as the page opens it (OsirisMap.tsx). */
export const WHOLE_EARTH_ZOOM = 1.8;
const MOST_LAT = 20;
/** Fewer spots than this in view are as good as none: who asks for the quakes does not ask for one dot. */
export const FEW = 3;
/** From here on the view is one country, or a part of one. */
const ONE_COUNTRY_FROM = 4;
/** Rows that come bit by bit are given this long for the first few that stand in view. */
export const PATIENCE_MS = 1_500;
/** Rows that come later than this come behind something else that he looks at by now. */
export const TOO_LATE_MS = 12_000;

interface Place { readonly lat: number; readonly lng: number }
export interface Camera extends Place { readonly zoom: number; readonly pitch: number }
/** Up to the whole earth; to the mountains nearest to the view; or to those of the box that he named. */
export type Goes = Camera | 'heights' | Bbox;

export interface Seen {
  readonly active: Record<string, boolean>;
  readonly data: Record<string, unknown>;
  readonly camerasAreIn: boolean;
  /** What of each layer stands in view, as the page tells it. */
  readonly inView: InView | null;
  readonly now: number;
}
interface Order { readonly ids: readonly string[]; readonly since: number; readonly box?: Bbox }

const RAD = Math.PI / 180;
/** From the middle of the earth to a place on it, and back. */
type Arrow = readonly [number, number, number];
const arrowTo = ({ lat, lng }: Place): Arrow => [Math.cos(lat * RAD) * Math.cos(lng * RAD), Math.cos(lat * RAD) * Math.sin(lng * RAD), Math.sin(lat * RAD)];
const placeOf = ([x, y, z]: Arrow): Place => ({ lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lng: Math.atan2(y, x) / RAD });
/** A spot farther than this from the middle of the side that is seen stands at its edge, or behind it. */
const WELL_SEEN = Math.cos(65 * RAD);
const SIDES: readonly Place[] = Array.from({ length: 24 }, (_, i) => ({ lat: 0, lng: i * 15 - 180 }));
/** While so many of the most that one side can show are seen from here, the earth is not turned. */
const NEARLY_ALL = 0.7;

/** The whole earth, turned to where the camera stood; and where few of these spots are seen from there, to the middle of the most that one side shows. */
export function wholeEarth({ lat, lng }: Place, spots: readonly Place[] = []): Camera {
  const over = (place: Place): Camera => ({ lat: Math.max(-MOST_LAT, Math.min(MOST_LAT, place.lat)), lng: place.lng, zoom: WHOLE_EARTH_ZOOM, pitch: 0 });
  const arrows = spots.map(arrowTo), here = over({ lat, lng });
  const seenFrom = (place: Place): Arrow[] => { const [x, y, z] = arrowTo(place); return arrows.filter(([a, b, c]) => a * x + b * y + c * z > WELL_SEEN); };
  const most = SIDES.map(seenFrom).reduce((a, b) => (b.length > a.length ? b : a));
  return seenFrom(here).length >= NEARLY_ALL * most.length ? here : over(placeOf(most.reduce<Arrow>(([x, y, z], [a, b, c]) => [x + a, y + b, z + c], [0, 0, 0])));
}

/** Where the camera has to go for this order; `stays` where enough of it is in view, `waits` where that is not known yet. */
function whereTo({ ids, since, box }: Order, { active, data, camerasAreIn, inView, now }: Seen): Goes | 'stays' | 'waits' {
  if (inView === null) return 'waits';
  const { zoom, rows, coming } = inView;
  if (box !== undefined) return zoom >= ONE_COUNTRY_FROM && zoom < TERRAIN_MIN_ZOOM ? box : 'stays';
  if (ids.includes('terrain_elevation')) return zoom >= ONE_COUNTRY_FROM ? 'heights' : 'stays';
  // The houses have their own way down (stand-up.ts), and an answer to a question of his stands where he asked.
  if (zoom < PART_OF_THE_EARTH_FROM || ids.includes('terrain_3d') || ids.some(isQuestion)) return 'stays';
  const spots = ids.filter(isCounted);
  if (spots.length === 0) return wholeEarth(inView);
  const all = rowsInView(active, data, zoom, null, camerasAreIn).rows;
  if (spots.some((id) => (rows[id] ?? 0) > 0 && rows[id] >= Math.min(FEW, all[id] ?? FEW))) return 'stays';
  const late = now - since >= PATIENCE_MS;
  if (spots.some((id) => (coming.includes(id) || isHalfHere(id, camerasAreIn)) && !(late && (all[id] ?? 0) >= FEW))) return 'waits';
  return spots.some((id) => (all[id] ?? 0) > 0) ? wholeEarth(inView, spotsOf(spots, data)) : 'stays';
}

/** The last order that turned a layer on, until its camera is settled. */
export class Asked {
  private order: Order | null = null;
  /** Counts what moved the view or changed what is on, so a slow answer knows whether it still stands for this order. */
  turn = 0;

  /** An order for layers; with none turned on there is nothing to go and see. */
  layers(on: readonly string[], now: number): void {
    this.turn += 1;
    this.order = on.length === 0 ? null : { ids: on, since: now };
  }

  /** A camera of his: his order names a place, with its box where it has one, or his hand is on the map. */
  camera(box?: Bbox): void {
    this.turn += 1;
    this.order = box !== undefined && this.order?.ids.includes('terrain_elevation') ? { ...this.order, box } : null;
  }

  /** Where the camera goes now for the order, once; null: nowhere, or not yet. */
  next(seen: Seen): Goes | null {
    if (this.order === null) return null;
    const to = seen.now - this.order.since > TOO_LATE_MS ? 'stays' : whereTo(this.order, seen);
    if (to === 'waits') return null;
    this.order = null;
    return to === 'stays' ? null : to;
  }
}

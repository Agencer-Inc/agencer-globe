/**
 * THE MOUNTAINS, READ OFF THE LAND ITSELF.
 *
 * "Show me the mountains." over Paris raised the ground of Paris, and that is flat. "Show me the mountains of Switzerland."
 * framed the whole country, and from so far away no ground is raised. The mountains are where the land is high, so nobody
 * names them here: a few pictures of the land's height are read (the same tiles that raise the ground, terrain-tiles.ts),
 * and the camera goes to the highest ground of the place that he named, or else of the nearest range. No high ground there,
 * or no picture of it: null.
 */

import { TERRAIN_MIN_ZOOM } from './map-terrain';
import { FROM_THE_SIDE } from './stand-up';
import { terrainTiles } from './terrain-tiles';

/** Metres above the sea, the mean of some kilometres of land: from here on it is a range. A lone hill is none. */
export const HIGH = 1_200;
/** In a place that he named its own highest ground counts, down to this: Scotland's are mountains, too. */
export const HIGH_FOR_A_PLACE = 400;
/** The highest ground of the nearest range stands within this of its nearest edge. */
const RANGE_KM = 200;
/** For the nearest range: at this zoom one point of a picture is seven to ten kilometres wide, and four pictures reach a thousand kilometres. */
const NEAREST_ZOOM = 4;
const CLOSEST_ZOOM = 8;
const LOAD_MS = 5_000;
const KM_PER_DEGREE = 111.2;

export interface Place { readonly lat: number; readonly lng: number }
/** West, south, east, north. */
export type Bbox = readonly [number, number, number, number];
interface Tile { readonly z: number; readonly x: number; readonly y: number }
/** One picture of the land's height: how many points it has on a side, and the metres at each. */
export interface Land extends Tile { readonly size: number; readonly metres: (px: number, py: number) => number }
interface Point extends Place { readonly metres: number }

/** The flat map of the whole earth, 0 to 1 from west to east and from north to south, and back. */
const acrossAt = (lng: number): number => (lng + 180) / 360;
const downAt = (lat: number): number => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
const latAt = (down: number): number => (Math.atan(Math.sinh(Math.PI * (1 - 2 * down))) * 180) / Math.PI;

function tilesBetween(z: number, west: number, north: number, east: number, south: number): Tile[] {
  const side = 2 ** z, tiles: Tile[] = [];
  for (let y = Math.max(0, Math.floor(north * side)); y <= Math.min(side - 1, Math.floor(south * side)); y += 1) {
    for (let x = Math.floor(west * side); x <= Math.floor(east * side); x += 1) tiles.push({ z, x: ((x % side) + side) % side, y });
  }
  return tiles;
}

/** Four tiles at the most: half a tile on every side of a place, or the whole of a box, as near as four allow. */
export function tilesFor(where: Place | Bbox): Tile[] {
  if ('lat' in where) {
    const x = acrossAt(where.lng), y = downAt(where.lat), half = 0.5 / 2 ** NEAREST_ZOOM;
    return tilesBetween(NEAREST_ZOOM, x - half, y - half, x + half, y + half);
  }
  const [west, south, east, north] = where, left = acrossAt(west), right = acrossAt(east) + (east < west ? 1 : 0), top = downAt(north), bottom = downAt(south);
  return tilesBetween(Math.min(CLOSEST_ZOOM, Math.floor(-Math.log2(Math.max(right - left, bottom - top)))), left, top, right, bottom);
}

/** Good enough for "which is nearer": a flat piece of the earth, narrower towards the poles. */
function kmBetween(a: Place, b: Place): number {
  const wide = ((((b.lng - a.lng + 180) % 360) + 360) % 360) - 180;
  return KM_PER_DEGREE * Math.hypot(b.lat - a.lat, wide * Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180));
}

function pointsAbove(least: number, lands: readonly Land[]): Point[] {
  const points: Point[] = [];
  for (const { z, x, y, size, metres } of lands) {
    for (let py = 0; py < size; py += 1) {
      const lat = latAt((y + (py + 0.5) / size) / 2 ** z);
      for (let px = 0; px < size; px += 1) {
        const up = metres(px, py);
        if (up >= least) points.push({ lat, lng: ((x + (px + 0.5) / size) / 2 ** z) * 360 - 180, metres: up });
      }
    }
  }
  return points;
}

/** The highest ground of the box, or of the range that is nearest to the place. Null where these pictures have none. */
export function highGround(where: Place | Bbox, lands: readonly Land[]): Place | null {
  let points: Point[];
  if ('lat' in where) {
    const range = pointsAbove(HIGH, lands).map(point => ({ ...point, km: kmBetween(where, point) }));
    const edge = range.reduce((near, { km }) => Math.min(near, km), Infinity);
    points = range.filter(({ km }) => km <= edge + RANGE_KM);
  } else {
    const [west, south, east, north] = where, wide = (((east - west) % 360) + 360) % 360;
    points = pointsAbove(HIGH_FOR_A_PLACE, lands).filter(({ lat, lng }) => lat >= south && lat <= north && (((lng - west) % 360) + 360) % 360 <= wide);
  }
  const top = points.reduce<Point | null>((highest, point) => (highest === null || point.metres > highest.metres ? point : highest), null);
  return top && { lat: top.lat, lng: top.lng };
}

/** A picture's points as metres: the height is written in its red, green and blue (terrarium). */
async function landOf(png: ArrayBuffer, tile: Tile): Promise<Land> {
  const picture = await createImageBitmap(new Blob([png], { type: 'image/png' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const canvas = document.createElement('canvas'), size = picture.width;
  canvas.width = size;
  canvas.height = size;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) throw new Error('no canvas to read the land from');
  pen.drawImage(picture, 0, 0);
  picture.close();
  const { data } = pen.getImageData(0, 0, size, size);
  return { ...tile, size, metres: (px, py) => { const i = (py * size + px) * 4; return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32_768; } };
}

/** The camera for the mountains of a box, or nearest to a place: over their highest ground, so close that it is raised, and seen from the side. */
export async function mountainsOf(where: Place | Bbox, load = terrainTiles(), read = landOf): Promise<(Place & { zoom: number; pitch: number }) | null> {
  const stop = new AbortController(), late = setTimeout(() => stop.abort(new Error('the land took too long')), LOAD_MS);
  const lands = await Promise.allSettled(tilesFor(where).map(async tile => read(await load(`osiris-dem://${tile.z}/${tile.x}/${tile.y}`, stop.signal), tile)));
  clearTimeout(late);
  const top = highGround(where, lands.flatMap(land => (land.status === 'fulfilled' ? [land.value] : [])));
  return top && { ...top, zoom: TERRAIN_MIN_ZOOM + 0.8, pitch: FROM_THE_SIDE };
}

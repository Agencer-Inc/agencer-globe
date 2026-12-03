/**
 * The box a CAMERA should frame for a place (Dec 3 ride: Tokyo, France,
 * Portugal and the Netherlands framed mostly ocean).
 *
 * A place's published box covers its whole legal shape, far islands and
 * overseas territories included. That box is right for SEARCHING an area
 * ("earthquakes in Portugal" must keep the Azores) and stays the place's
 * `bbox`. For LOOKING at a place it is wrong: Tokyo's reaches 1,800 km into the
 * Pacific, France's spans the planet. This is the second box, `frameBbox`.
 *
 * From the shape's pieces (outer rings), it starts at the piece that holds the
 * place's own point (the largest piece when none does), then takes in every
 * piece lying within half the current box's size of it, again and again, so a
 * coastal island or an island chain stays and a territory an ocean away does
 * not. Distances are in degrees with longitude scaled by the box's latitude:
 * rough, and only used to tell "next to" from "an ocean away".
 *
 * undefined means "frame the published box": a shape of one piece, a shape
 * whose pieces were all taken in, a piece across the 180th meridian (its box
 * would wrap the world the wrong way), or no usable shape at all.
 */

type Box = [number, number, number, number];

/** How close a piece must be, as a share of the current box's size. */
const NEAR_SHARE = 0.5;

/** The outer rings of a GeoJSON Polygon or MultiPolygon, or null for anything else. */
function outerRings(geometry: unknown): number[][][] | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const g = geometry as { type?: unknown; coordinates?: unknown };
  if (!Array.isArray(g.coordinates)) return null;
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  if (!polygons) return null;
  const rings: number[][][] = [];
  for (const polygon of polygons) {
    const ring = Array.isArray(polygon) ? polygon[0] : undefined;
    if (!Array.isArray(ring) || ring.length < 4) return null;
    for (const p of ring) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    }
    rings.push(ring as number[][]);
  }
  return rings;
}

function boxOf(ring: number[][]): Box {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of ring) {
    if (x < w) w = x; if (x > e) e = x;
    if (y < s) s = y; if (y > n) n = y;
  }
  return [w, s, e, n];
}

/** Ray casting: is (lng, lat) inside the ring? */
function holds(ring: number[][], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Shoelace area in square degrees: enough to say which piece is largest. */
function area(ring: number[][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

const lngScale = (b: Box): number => Math.cos((((b[1] + b[3]) / 2) * Math.PI) / 180);

/** The box's size: its longer side, longitude scaled. */
const sizeOf = (b: Box): number => Math.max((b[2] - b[0]) * lngScale(b), b[3] - b[1]);

/** The gap between two boxes, 0 when they touch or overlap. */
function gap(a: Box, b: Box): number {
  const dx = Math.max(0, a[0] - b[2], b[0] - a[2]) * lngScale(a);
  const dy = Math.max(0, a[1] - b[3], b[1] - a[3]);
  return Math.hypot(dx, dy);
}

export function frameBoxFor(geometry: unknown, point: { lat: number; lng: number }): Box | undefined {
  const rings = outerRings(geometry);
  if (!rings || rings.length < 2) return undefined;
  const boxes = rings.map(boxOf);
  if (boxes.some((b) => b[2] - b[0] > 180)) return undefined;

  let seed = rings.findIndex((r) => holds(r, point.lng, point.lat));
  if (seed < 0) {
    seed = 0;
    for (let i = 1; i < rings.length; i++) if (area(rings[i]) > area(rings[seed])) seed = i;
  }

  let frame: Box = [...boxes[seed]] as Box;
  const taken = new Set([seed]);
  for (let grew = true; grew; ) {
    grew = false;
    for (let i = 0; i < boxes.length; i++) {
      if (taken.has(i) || gap(frame, boxes[i]) > sizeOf(frame) * NEAR_SHARE) continue;
      const b = boxes[i];
      frame = [Math.min(frame[0], b[0]), Math.min(frame[1], b[1]), Math.max(frame[2], b[2]), Math.max(frame[3], b[3])];
      taken.add(i);
      grew = true;
    }
  }
  return taken.size === rings.length ? undefined : frame;
}

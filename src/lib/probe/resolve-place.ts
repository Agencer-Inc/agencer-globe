/**
 * OSIRIS probe — a place NAME becomes a box, on this side of the wire.
 *
 * WHY THIS IS SHARED RATHER THAN PER-DOOR. planLookup resolves a place against
 * lib/earth/places.ts, which is FIVE hand-typed boxes. That is correct for the
 * planner — it is synchronous, it never touches the network, and a fuzzy index
 * behind it would make "Springfield" silently one of forty Springfields — but
 * it is not the earth, and both doors need the earth.
 *
 * The pane door got this first and the brain door did not, which left the two
 * disagreeing about how wide the world is: an operator could type "Warsaw" into
 * the panel and have it work, then ask the brain about Warsaw and have the same
 * server refuse the name. Same server, same question, two answers. So it lives
 * here and both call it.
 *
 * WHAT THE BRAIN NO LONGER HAS TO DO. It used to resolve a name to a box itself
 * — POST /api/earth/resolve, read the candidates, pick one — and then send the
 * box to the lookup door. Two round trips for one question, and the first of
 * them is where a slow geocoder turned into a lookup that outlived the brain's
 * own timeout. Now it sends the name.
 *
 * WHICH ONE IT PICKED IS REPORTED, NEVER ASSUMED. The top hit is used, and the
 * answer carries what it was and what else matched, so a caller can say "Warsaw,
 * Masovian Voivodeship" rather than implying there was only one Warsaw. That is
 * the honest middle between refusing every ambiguous name and silently choosing.
 */

import type { Bbox } from '../earth/places';

/** Long enough for geosearch's Photon-plus-Nominatim pair and its merge. */
export const GEOCODE_TIMEOUT_MS = 20_000;

/**
 * Half a degree, ~55km at the equator. Wide enough that a city's news falls
 * inside it, narrow enough that it is still that city rather than its country.
 */
const DERIVED_PAD_DEG = 0.15;

export interface ResolvedPlace {
  bbox: Bbox;
  /** What the geocoder called it. */
  label: string;
  /** The line that tells two places of one name apart. */
  context: string;
  /** 'upstream' when the publisher drew the box; 'derived' when we did. */
  bboxSource: 'upstream' | 'derived';
  /** Other names that matched, so a caller can say it chose rather than found. */
  alsoMatched: { label: string; context: string }[];
}

interface GeoHit {
  name?: unknown;
  context?: unknown;
  lat?: unknown;
  lng?: unknown;
  bbox?: unknown;
  bboxSource?: unknown;
}

const str = (v: unknown): string =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : '';

/** Thrown when the geocoder could not be REACHED. Not the same as no match. */
export class GeocoderUnreachable extends Error {}

/** A box from a hit, preferring the publisher's own over one we draw. */
export function boxFor(hit: GeoHit): { bbox: Bbox; bboxSource: 'upstream' | 'derived' } | null {
  if (Array.isArray(hit.bbox) && hit.bbox.length === 4 && hit.bbox.every(n => typeof n === 'number' && Number.isFinite(n))) {
    return { bbox: hit.bbox as Bbox, bboxSource: 'upstream' };
  }
  const { lat, lng } = hit;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  /* A point with a square drawn round it, marked as ours. The resolve door's
     candidates carry the same distinction for the same reason: a box somebody
     surveyed and a box we invented must not look alike to whatever reads it. */
  return {
    bbox: [lng - DERIVED_PAD_DEG, lat - DERIVED_PAD_DEG, lng + DERIVED_PAD_DEG, lat + DERIVED_PAD_DEG],
    bboxSource: 'derived',
  };
}

/**
 * Read a geosearch answer into a place, or null when it genuinely knew none.
 *
 * Pure, so the shape can be pinned without a network.
 */
export function placeFromResults(results: unknown): ResolvedPlace | null {
  if (!Array.isArray(results) || results.length === 0) return null;

  for (const raw of results as GeoHit[]) {
    if (!raw || typeof raw !== 'object') continue;
    const box = boxFor(raw);
    if (!box) continue;

    /* Everything else that came back, named. Capped because this rides into a
       model's context and forty Springfields is not more honest than three. */
    const alsoMatched = (results as GeoHit[])
      .filter(other => other !== raw && str(other?.name) !== '')
      .slice(0, 3)
      .map(other => ({ label: str(other.name), context: str(other.context) }));

    return {
      bbox: box.bbox,
      bboxSource: box.bboxSource,
      label: str(raw.name),
      context: str(raw.context),
      alsoMatched,
    };
  }
  return null;
}

/**
 * Geocode a name through this app's own geosearch route.
 *
 * Returns null when the geocoder ANSWERED and knew nothing — a real "no such
 * place" — and throws GeocoderUnreachable when it could not be asked. Those are
 * different facts and a caller refuses them differently; collapsing them is the
 * bug that had the brain telling an operator that New York does not exist.
 */
export async function resolvePlaceName(name: string, origin: string): Promise<ResolvedPlace | null> {
  let res: Response;
  try {
    res = await fetch(
      `${origin}/api/geosearch?q=${encodeURIComponent(name)}`,
      { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS) },
    );
  } catch (e) {
    throw new GeocoderUnreachable(e instanceof Error ? e.message : String(e));
  }
  if (!res.ok) throw new GeocoderUnreachable(`the geocoder answered ${res.status}`);

  const data = await res.json().catch(() => null) as { results?: unknown } | null;
  return placeFromResults(data?.results);
}

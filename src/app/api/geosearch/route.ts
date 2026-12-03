import { NextResponse } from 'next/server';
import { httpJson } from '@/lib/httpJson';
import { processSingleton } from '@/lib/process-singleton';
import { frameBoxFor } from '@/lib/frame-box';

export const maxDuration = 20;

/**
 * OSIRIS — Location search for the route planner.
 *
 * Nominatim alone was the problem: it is a *geocoder*, not a type-ahead index,
 * so it needs near-complete input. Measured side by side, "eiffel tow" returns
 * nothing from Nominatim and the correct Paris landmark from Photon; "sydny
 * opera house" (typo) returns one weak hit vs six good ones.
 *
 * Photon is Komoot's autocomplete index over the same OSM data — prefix and
 * fuzzy tolerant — so it leads. Nominatim still runs as a supplement because it
 * resolves some structured/administrative phrasings Photon ranks poorly, and
 * merging the two is what closes the "location is 100% missing" gap.
 *
 * Both are keyless OSM community services and both ask for an identifying
 * User-Agent, which lib/httpJson supplies.
 */

const PHOTON = 'https://photon.komoot.io/api';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

export interface GeoResult {
  name: string;
  context: string;
  lat: number;
  lng: number;
  kind: string;
  source: 'photon' | 'nominatim';
  /** Nominatim importance, when the hit came from there. Ranking only. */
  score?: number;
  /**
   * [west, south, east, north], when the provider reported one.
   *
   * Both upstreams send a real box for administrative features and both were
   * read for their centre point alone. The earth server's place table stores a
   * BOX rather than a dot — "flights over Paris" needs an area — so this is the
   * whole reason a country or a region can be resolved there at all.
   *
   * Absent when the provider sent none. It is never derived here: a box this
   * route invented would be indistinguishable from one the publisher stated,
   * and the consumer needs to know which it got.
   */
  bbox?: [number, number, number, number];
  /** Only ever 'upstream' here. Present so a consumer can tell it apart from a
   *  box derived downstream, without inspecting the numbers. */
  bboxSource?: 'upstream';
  /**
   * The part of the place worth LOOKING at, when that is smaller than `bbox`
   * (lib/frame-box.ts): the mainland and the islands near it, without the
   * territories an ocean away. For a camera only. `bbox` stays the whole shape,
   * because searching an area ("earthquakes in Portugal") must keep the Azores.
   * Absent when there is nothing to leave out, or no shape to judge.
   */
  frameBbox?: [number, number, number, number];
}

/**
 * The Photon fields this route reads, named rather than left to a string index
 * signature — `extent` is an array, and an index signature of strings cannot
 * hold one without widening every other field to match.
 */
interface PhotonProps {
  name?: string;
  street?: string;
  housenumber?: string;
  district?: string;
  city?: string;
  state?: string;
  country?: string;
  osm_key?: string;
  osm_value?: string;
  /** [west, north, east, south] — Photon's own order, not GeoJSON's. */
  extent?: number[];
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: PhotonProps;
}

interface NominatimRow {
  display_name?: string;
  lat?: string;
  lon?: string;
  class?: string;
  type?: string;
  name?: string;
  importance?: number;
  /** [south, north, west, east], as strings. Nominatim's own order. */
  boundingbox?: string[];
  /** The coarse outline asked for with polygon_geojson. Read for frameBbox, never passed on. */
  geojson?: unknown;
}

/** Four finite numbers, in range, south below north. Anything else is dropped
 *  rather than half-read: a partly-parsed box is a wrong answer that looks
 *  right, and the earth server would filter a whole layer through it. */
function validBbox(box: number[]): [number, number, number, number] | undefined {
  if (box.length !== 4 || !box.every(n => Number.isFinite(n))) return undefined;
  const [west, south, east, north] = box;
  if (west < -180 || west > 180 || east < -180 || east > 180) return undefined;
  if (south < -90 || south > 90 || north < -90 || north > 90) return undefined;
  if (south > north) return undefined;
  return [west, south, east, north];
}

/**
 * Nominatim's importance above which a hit is treated as globally prominent.
 * Photon is the better prefix matcher but ranks purely lexically — searching
 * "heathrow" puts Heathrow, Florida above London Heathrow Airport. Nominatim
 * scores the airport 0.606 and the town 0.352, so this promotes the former
 * without disturbing queries Nominatim can't answer at all.
 */
const PROMINENT = 0.5;

/** Collapse OSM class/value pairs into the handful of kinds the UI icons. */
export function classifyKind(key?: string, value?: string): string {
  if (!key) return 'place';
  if (key === 'place' && ['country'].includes(value || '')) return 'country';
  if (key === 'place' && ['state', 'region', 'province', 'county'].includes(value || '')) return 'region';
  if (key === 'place' && ['city', 'town', 'village', 'hamlet', 'municipality'].includes(value || '')) return 'city';
  if (key === 'boundary') return 'region';
  if (key === 'highway' || key === 'street') return 'street';
  if (key === 'building' || key === 'address' || value === 'house') return 'address';
  if (['amenity', 'tourism', 'shop', 'leisure', 'historic', 'office', 'railway', 'aeroway', 'natural', 'man_made'].includes(key)) {
    return 'poi';
  }
  return 'place';
}

export function normalizePhoton(f: PhotonFeature): GeoResult | null {
  const c = f?.geometry?.coordinates;
  const p = f?.properties;
  if (!c || c.length < 2 || !p) return null;
  const [lng, lat] = c;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  // Photon splits an address across name/housenumber/street
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const name = p.name || street || p.city || p.country || 'Unnamed place';
  const context = [p.name && street ? street : null, p.district, p.city, p.state, p.country]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i)
    .slice(0, 3)
    .join(', ');

  // Photon states its extent as [west, north, east, south] — north and south
  // the opposite way round from a GeoJSON bbox. Reordered here, at the one
  // place that reads it, and pinned in the test against a country whose box
  // can be checked on a map.
  const extent = Array.isArray(p.extent)
    ? validBbox([p.extent[0], p.extent[3], p.extent[2], p.extent[1]])
    : undefined;

  return {
    name, context, lat, lng,
    kind: classifyKind(p.osm_key, p.osm_value),
    source: 'photon',
    ...(extent ? { bbox: extent, bboxSource: 'upstream' as const } : {}),
  };
}

export function normalizeNominatim(r: NominatimRow): GeoResult | null {
  const lat = parseFloat(r?.lat || '');
  const lng = parseFloat(r?.lon || '');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const parts = (r.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);

  // Nominatim states its box as [south, north, west, east], as STRINGS.
  // Reordered and parsed here, and pinned in the test the same way Photon's is.
  const box = Array.isArray(r.boundingbox)
    ? validBbox([r.boundingbox[2], r.boundingbox[0], r.boundingbox[3], r.boundingbox[1]].map(Number))
    : undefined;
  const framed = box ? frameBoxFor(r.geojson, { lat, lng }) : undefined;
  const frame = framed ? validBbox(framed) : undefined;

  return {
    name: r.name || parts[0] || 'Unnamed place',
    context: parts.slice(1, 4).join(', '),
    lat,
    lng,
    kind: classifyKind(r.class, r.type),
    source: 'nominatim',
    score: typeof r.importance === 'number' ? r.importance : undefined,
    ...(box ? { bbox: box, bboxSource: 'upstream' as const } : {}),
    ...(frame ? { frameBbox: frame } : {}),
  };
}

/** Roughly 100 m — close enough that two hits are the same place. */
const DEDUPE_DEG = 0.001;

/**
 * One place at two administrative levels (Dec 3 ride, G1): "Lisbon" came back
 * as the city and as the district around it, the same name in the same
 * country. Downstream they read as two places alike enough to ask about. When
 * the names match (the caller checks), the contexts match, and either box holds
 * the other's point, they are one place: the higher-ranked one is kept. A
 * differing context keeps both, so New York the state and New York the city
 * stay two choices.
 */
function sameAtTwoLevels(a: GeoResult, b: GeoResult): boolean {
  if (a.context.toLowerCase() !== b.context.toLowerCase()) return false;
  const holds = (box: GeoResult['bbox'], p: GeoResult) =>
    box !== undefined && box[0] <= box[2] &&
    p.lng >= box[0] && p.lng <= box[2] && p.lat >= box[1] && p.lat <= box[3];
  return holds(a.bbox, b) || holds(b.bbox, a);
}

/**
 * Merge provider results, Photon first, dropping anything the other provider
 * already covers at effectively the same coordinate with the same name.
 */
export function mergeResults(primary: GeoResult[], secondary: GeoResult[], limit = 8): GeoResult[] {
  const out: GeoResult[] = [];

  const isDuplicate = (r: GeoResult) =>
    out.some(
      (o) =>
        o.name.toLowerCase() === r.name.toLowerCase() &&
        ((Math.abs(o.lat - r.lat) < DEDUPE_DEG && Math.abs(o.lng - r.lng) < DEDUPE_DEG) ||
          sameAtTwoLevels(o, r)),
    );

  // A landmark the world knows leads, whichever index found it; everything else
  // keeps Photon's ordering, which is what makes partial input work.
  const prominent = secondary
    .filter((r) => (r.score ?? 0) >= PROMINENT)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const rest = secondary.filter((r) => (r.score ?? 0) < PROMINENT);

  for (const r of [...prominent, ...primary, ...rest]) {
    if (out.length >= limit) break;
    if (!isDuplicate(r)) out.push(r);
  }
  return out;
}

/**
 * Photon leads, so it gets the longer budget; Nominatim supplements, so it gets
 * a shorter one and is allowed to lose the race without taking the answer down
 * with it.
 *
 * Both were 8000 ms, and both ran under a Promise.all that waited for the
 * slower. Measured against the live services that was not a ceiling but the
 * common case: "New York City" cost 8.0 s three times running and came back
 * empty, because an empty list was also what a timeout produced.
 */
const PHOTON_TIMEOUT_MS = 12000;
const NOMINATIM_TIMEOUT_MS = 7000;

/**
 * Did the upstream ANSWER, and separately, what did it say?
 *
 * The whole bug this route carried was collapsing those two questions into one
 * empty array. `optional()` is right for enrichment that may be skipped; it is
 * wrong here, where the difference between "no such place" and "the geocoder
 * did not reply" is the difference between a true statement and a false one.
 */
type Attempt = { ok: true; rows: GeoResult[] } | { ok: false; error: string };

async function attempt(p: Promise<GeoResult[]>): Promise<Attempt> {
  try {
    return { ok: true, rows: await p };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function searchPhoton(q: string, lat?: number, lng?: number): Promise<GeoResult[]> {
  let url = `${PHOTON}/?q=${encodeURIComponent(q)}&limit=8&lang=en`;
  // Bias toward what the operator is currently looking at
  if (Number.isFinite(lat) && Number.isFinite(lng)) url += `&lat=${lat}&lon=${lng}`;
  const json = await httpJson<{ features?: PhotonFeature[] }>(url, { timeoutMs: PHOTON_TIMEOUT_MS });
  return (json.features || []).map(normalizePhoton).filter((r): r is GeoResult => r !== null);
}

async function searchNominatim(q: string): Promise<GeoResult[]> {
  // The outline is only for frameBbox, so it is asked for coarse (about 5 km):
  // small enough to keep this type-ahead call light.
  const url = `${NOMINATIM}?q=${encodeURIComponent(q)}&format=json&limit=6&addressdetails=0&polygon_geojson=1&polygon_threshold=0.05`;
  const json = await httpJson<NominatimRow[]>(url, { timeoutMs: NOMINATIM_TIMEOUT_MS });
  return (Array.isArray(json) ? json : []).map(normalizeNominatim).filter((r): r is GeoResult => r !== null);
}

/**
 * A cache of ANSWERS, which is not the same as a cache of rows.
 *
 * lib/sourceCache deliberately refuses to serve an entry with no rows, because
 * for a camera index an empty answer means the fetch went wrong. Here it means
 * the opposite: the world was asked and it has no such place, which is a fact
 * worth keeping. Storing it under that rule was impossible — every miss re-paid
 * the full upstream cost, which is how one typo came to cost 8 s on every
 * keystroke that repeated it.
 *
 * So: a local store that caches an empty answer and never caches a failure.
 */
interface GeoEntry {
  results: GeoResult[];
  expiresAt: number;
  inflight: Promise<GeoResult[]> | null;
}

const geoCache = processSingleton('geosearch.answers', () => new Map<string, GeoEntry>());

const GEO_TTL_MS = 10 * 60 * 1000;
const GEO_MAX_ENTRIES = 500;

/** Map keeps insertion order, so the oldest question evicts first. */
function evictGeoIfNeeded(): void {
  if (geoCache.size <= GEO_MAX_ENTRIES) return;
  for (const k of geoCache.keys()) {
    if (geoCache.size <= GEO_MAX_ENTRIES) break;
    if (geoCache.get(k)?.inflight) continue;
    geoCache.delete(k);
  }
}

/** Thrown when neither index answered — never when both answered "no match". */
class GeocoderUnavailable extends Error {}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();
    const lat = parseFloat(searchParams.get('lat') || '');
    const lng = parseFloat(searchParams.get('lng') || '');

    if (q.length < 2) return NextResponse.json({ results: [] });

    // Bias is rounded so panning slightly still reuses the cached search.
    const biasKey = Number.isFinite(lat) && Number.isFinite(lng)
      ? `${lat.toFixed(1)},${lng.toFixed(1)}`
      : 'global';
    const key = `geosearch:${q.toLowerCase()}|${biasKey}`;

    const now = Date.now();
    const entry = geoCache.get(key);
    let results: GeoResult[];

    if (entry && now < entry.expiresAt) {
      results = entry.results;
    } else if (entry?.inflight) {
      // Concurrent misses share one upstream pair rather than stampeding it.
      results = await entry.inflight;
    } else {
      const inflight = (async () => {
        const [photon, nominatim] = await Promise.all([
          attempt(searchPhoton(q, lat, lng)),
          attempt(searchNominatim(q)),
        ]);

        // Neither index spoke. There is nothing true to say about this place,
        // so say nothing rather than saying "no such place".
        if (!photon.ok && !nominatim.ok) {
          throw new GeocoderUnavailable(
            `photon: ${photon.error}; nominatim: ${nominatim.error}`,
          );
        }

        const merged = mergeResults(
          photon.ok ? photon.rows : [],
          nominatim.ok ? nominatim.rows : [],
        );

        // Cache only a COMPLETE answer. A merge missing half its sources is a
        // usable reply but not an authoritative "this place does not exist",
        // and caching it would pin a partial outage in place for ten minutes.
        if (photon.ok && nominatim.ok) {
          geoCache.set(key, { results: merged, expiresAt: Date.now() + GEO_TTL_MS, inflight: null });
          evictGeoIfNeeded();
        } else {
          geoCache.delete(key);
        }
        return merged;
      })();

      geoCache.set(key, {
        results: entry?.results ?? [],
        expiresAt: entry?.expiresAt ?? 0,
        inflight,
      });

      try {
        results = await inflight;
      } catch (e) {
        // Never leave a rejected promise parked where the next caller awaits it.
        if (geoCache.get(key)?.inflight === inflight) geoCache.delete(key);
        throw e;
      }
    }

    return NextResponse.json(
      { results },
      { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' } },
    );
  } catch (error) {
    if (error instanceof GeocoderUnavailable) {
      // 504, not 200-with-nothing. A caller that cannot tell these apart will
      // report a slow network as an empty world.
      console.error('[OSIRIS] Geosearch upstreams unavailable:', error.message);
      return NextResponse.json(
        { results: [], error: 'geocoder_unavailable', detail: error.message },
        { status: 504 },
      );
    }
    console.error('[OSIRIS] Geosearch error:', error);
    return NextResponse.json({ results: [], error: 'Search failed' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';

/**
 * OSIRIS — NASA EONET, the Earth Observatory Natural Event Tracker.
 *
 * Named natural events with a position and a citation: a wildfire incident with
 * its IRWIN record, an iceberg with the USNIC bulletin that named it, a storm
 * with the track that produced it. Every row carries the publisher's own
 * coordinate, so these are real pins rather than anything this app inferred.
 *
 * WHAT THIS DOES *NOT* DUPLICATE, said plainly because the overlap is real:
 *
 *   - api/fires already reads EONET for VOLCANOES (route.ts:44) and NASA FIRMS
 *     for fire hotspots. FIRMS is a satellite thermal anomaly — a pixel that was
 *     hot when the satellite passed — while an EONET wildfire is a NAMED
 *     INCIDENT with an incident-management URL behind it. Related, not the same
 *     row, and the two answer different questions: "where is it burning right
 *     now" versus "which fires are being fought, and by whom".
 *   - api/earthquakes reads USGS, which is the authority EONET itself cites.
 *
 * What is genuinely uncovered is everything else EONET tracks: sea and lake ice,
 * severe storms, floods, landslides, dust and haze, drought, snow, temperature
 * extremes. Measured today, most of those categories are empty and the open set
 * is dominated by wildfires — which is a fact about this week's world, not about
 * the feed, and the category filter below exists so the layer can be read either
 * way.
 *
 * KEYLESS. EONET needs no key and states no rate limit. The api.data.gov key
 * this repo now holds is for api.nasa.gov, a different host with different
 * endpoints; sending it here would be a credential mailed to a service that
 * never asked for one.
 *
 * Docs: https://eonet.gsfc.nasa.gov/docs/v3
 */

const EONET = 'https://eonet.gsfc.nasa.gov/api/v3/events';

/** Long enough for a cold call, short enough not to hold a paint. */
const TIMEOUT_MS = 15_000;

/** The ceiling EONET itself accepts, and more than the map can usefully draw. */
const MAX_EVENTS = 500;

interface EonetGeometry {
  date?: unknown;
  type?: unknown;
  coordinates?: unknown;
  magnitudeValue?: unknown;
  magnitudeUnit?: unknown;
}

interface EonetEvent {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  link?: unknown;
  closed?: unknown;
  categories?: unknown;
  sources?: unknown;
  geometry?: unknown;
}

export interface NasaEventRow {
  id: string;
  lat: number;
  lng: number;
  title: string;
  category: string;
  /** ISO instant of the position used, which is the LATEST one EONET holds. */
  at: string | null;
  /** The event's own page, or the first citing source. Always http(s). */
  url: string | null;
  source: string | null;
  magnitude: string | null;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Only http(s) survives: these URLs come from third-party incident systems. */
function safeUrl(v: unknown): string | null {
  const s = str(v);
  if (s === null) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The position EONET most recently recorded.
 *
 * An event's geometry is a TRACK, not a dot — a storm reports a new point every
 * few hours and keeps the old ones. The last entry is where the thing is now,
 * and drawing the first would put a live hurricane where it was three days ago.
 * A polygon entry is skipped rather than reduced to its first vertex.
 */
export function latestPoint(geometry: unknown): { lat: number; lng: number; at: string | null; magnitude: string | null } | null {
  if (!Array.isArray(geometry)) return null;

  for (let i = geometry.length - 1; i >= 0; i--) {
    const g = geometry[i] as EonetGeometry;
    if (!g || typeof g !== 'object' || g.type !== 'Point') continue;
    const c = g.coordinates;
    if (!Array.isArray(c) || c.length < 2) continue;

    const [lng, lat] = c as number[];
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;

    const value = typeof g.magnitudeValue === 'number' ? g.magnitudeValue : null;
    const unit = str(g.magnitudeUnit);
    return {
      lat,
      lng,
      at: str(g.date),
      magnitude: value !== null ? `${value}${unit ? ` ${unit}` : ''}` : null,
    };
  }
  return null;
}

export function mapEvents(body: unknown): NasaEventRow[] {
  if (!body || typeof body !== 'object') return [];
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) return [];

  const rows: NasaEventRow[] = [];
  for (const raw of events as EonetEvent[]) {
    if (!raw || typeof raw !== 'object') continue;

    const id = str(raw.id);
    const point = latestPoint(raw.geometry);
    // An event with no point is not placed anywhere: EONET publishes polygon
    // footprints for some fires, and a polygon's first vertex is not a location.
    if (id === null || point === null) continue;

    const categories = Array.isArray(raw.categories) ? raw.categories : [];
    const category = str((categories[0] as { title?: unknown })?.title) ?? 'Event';

    const sources = Array.isArray(raw.sources) ? raw.sources : [];
    const firstSource = sources[0] as { id?: unknown; url?: unknown } | undefined;

    rows.push({
      id: `eonet-${id}`,
      lat: point.lat,
      lng: point.lng,
      title: str(raw.title) ?? category,
      category,
      at: point.at,
      // The event's own EONET page is the stable link; a citing source is the
      // fallback, because that is where the detail actually lives.
      url: safeUrl(raw.link) ?? safeUrl(firstSource?.url),
      source: str(firstSource?.id) ?? 'NASA EONET',
      magnitude: point.magnitude,
    });
  }
  return rows;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const category = (searchParams.get('category') || '').trim();

  const url = new URL(EONET);
  url.searchParams.set('status', 'open');
  url.searchParams.set('limit', String(MAX_EVENTS));
  // Lower-case ids, as EONET names them: wildfires, seaLakeIce, severeStorms…
  if (/^[a-zA-Z]+$/.test(category)) url.searchParams.set('category', category);

  try {
    const res = await fetch(url.toString(), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // Well over 2MB is impossible here (500 events of a few hundred bytes),
      // but this is a live feed and the layer's own TTL is the cache.
      next: { revalidate: 600 },
    });
    if (!res.ok) throw new Error(`EONET answered ${res.status}`);

    const events = mapEvents(await res.json());
    return NextResponse.json(
      { events, total: events.length },
      { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=1800' } },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.warn('[OSIRIS] EONET unavailable:', detail);
    /* Named, and NOT answered with an empty list: "no natural events on earth"
       is a claim this route is never in a position to make, and a caller cannot
       tell that apart from a fetch that fell over. */
    return NextResponse.json(
      { events: [], total: 0, error: detail },
      { status: /timed out|timeout|abort/i.test(detail) ? 504 : 502 },
    );
  }
}

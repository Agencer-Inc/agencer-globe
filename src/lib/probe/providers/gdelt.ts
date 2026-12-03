/**
 * OSIRIS probe — GDELT geocoded events.
 *
 * THE FIRST ADAPTER, AND DELIBERATELY THE KEYLESS ONE.
 *
 * GDELT publishes a 15-minute export of world events, each carrying real
 * ActionGeo coordinates for where the event happened — not where the publisher
 * sits, and not a keyword guessed onto a country. It needs no key, has no
 * quota, and answers today. That makes it the only source on the list that can
 * prove the whole spine end to end before anybody has sorted out credentials,
 * which is exactly what a first adapter is for.
 *
 * WHY IT READS THIS APP'S OWN ROUTE RATHER THAN GDELT DIRECTLY. The export is a
 * ZIP of TSV on a rotating timestamped URL, and lib/gdeltEvents.ts already
 * unzips it, walks back over empty windows, parses 61 columns and guards
 * null island. Re-implementing that here would be a second copy of a fiddly
 * parser, and the two would drift. api/gdelt-events already serves the result
 * as JSON, so this adapter reads that — the same thing the map layer reads,
 * which also means the brain and the pane cannot disagree about what is there.
 *
 * WHAT THIS IS NOT. GDELT's GEO 2.0 endpoint (api/v2/geo/geo) returns features
 * that are LOCATIONS with articles attached, not articles with locations, and
 * it was answering 404 for every parameter combination when this was written —
 * a documented recurring condition. Nothing here depends on it.
 */

import { selfOrigin } from '../../earth/registry';
import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

/** The shape api/gdelt-events answers with. Mirrors GdeltEvent in gdeltEvents.ts. */
interface GdeltRow {
  id?: unknown;
  lat?: unknown;
  lng?: unknown;
  name?: unknown;
  country?: unknown;
  event_code?: unknown;
  root_code?: unknown;
  quad?: unknown;
  quad_label?: unknown;
  goldstein?: unknown;
  tone?: unknown;
  articles?: unknown;
  sources?: unknown;
  url?: unknown;
  date?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export function parseGdelt(body: unknown): RawProbeRow[] {
  // A body that is not the shape we expect is no rows, never a throw. An
  // upstream that changes shape should degrade to an empty answer the caller
  // can see, not a 502 that looks like the network.
  if (!body || typeof body !== 'object') return [];
  const events = (body as { events?: unknown }).events;
  if (!Array.isArray(events)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of events as GdeltRow[]) {
    if (!raw || typeof raw !== 'object') continue;

    const lat = num(raw.lat);
    const lng = num(raw.lng);
    const id = str(raw.id);
    if (id === null) continue;

    rows.push({
      id: `gdelt-${id}`,
      label: str(raw.name) ?? 'Unnamed event',
      // The quadrant label is the sub-kind a filter matches on: lowercase and
      // from a closed set, never free text.
      kind: (str(raw.quad_label) ?? 'event').toLowerCase().replace(/\s+/g, '_'),
      url: str(raw.url),
      // GDELT names no publisher. The source url's domain is all there is, and
      // deriving a publisher name from it would be inventing one — so this is
      // null and the popup falls back to the catalogue row's source.
      publisher: null,
      at: str(raw.date),
      // Only rows with real coordinates claim a position. The rest go to
      // placeRow as locationless and are counted, not dropped.
      ...(lat !== null && lng !== null ? { position: { lat, lng } } : {}),
      props: {
        country: str(raw.country),
        event_code: str(raw.event_code),
        root_code: str(raw.root_code),
        quad_label: str(raw.quad_label),
        goldstein: num(raw.goldstein),
        tone: num(raw.tone),
        articles: num(raw.articles),
        sources: num(raw.sources),
      },
    });
  }
  return rows;
}

export function requestGdelt(plan: ProbePlan): ProbeRequest {
  // The route takes no bbox: GDELT exports the whole world per window, and
  // runLookup narrows to the scope after placement. `limit` is asked for
  // generously because one call covers whatever box the caller named, and a
  // tight limit here would silently empty a small box.
  const url = new URL('/api/gdelt-events', selfOrigin());
  url.searchParams.set('limit', String(plan.provider.capability.maxPerCall));
  return { url: url.toString(), headers: { Accept: 'application/json' } };
}

export const gdeltProvider: ProbeProvider = {
  id: 'gdelt',
  catalogId: 'gdelt_events',
  /** Keyless. GDELT is free and unauthenticated; there is no key to name. */
  credentialEnv: null,
  // This adapter's one legitimate host is this app itself, for the reason in
  // the header. The real upstream is named in the catalogue row's sourceUrl.
  host: '127.0.0.1',
  capability: {
    bbox: true,
    country: false,
    query: false,
    needsTopic: false,
    since: false,
    maxPerCall: 2000,
  },
  geoTier: 'native',
  precision: 'point',
  quota: {
    // Not a vendor limit — there isn't one. This is a runaway-loop guard, so a
    // model that asks in a cycle trips a named refusal instead of hammering
    // this app's own route all afternoon.
    perDay: 2000,
    note: 'GDELT publishes the 15-minute event export free, unauthenticated and unmetered. This ceiling is our own runaway guard, not the publisher\'s rule.',
  },
  // Well under the route's own 60s maxDuration: the route may walk back over
  // several empty 15-minute windows before it finds one with rows.
  timeoutMs: 30_000,
  // One GDELT window is 15 minutes, so a shorter TTL would re-fetch the same
  // rows and a much longer one would sit on a window after it had rolled.
  ttlMs: 15 * 60_000,
  request: requestGdelt,
  parse: parseGdelt,
};

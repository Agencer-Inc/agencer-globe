/**
 * OSIRIS probe — ACLED (acleddata.com).
 *
 * Armed conflict and protest events, one row per event, each with its own
 * latitude and longitude AND — uniquely on this list — the publisher's own
 * statement of how precise that position is. Nothing else here grades its own
 * coordinates, and this adapter carries that grading through rather than
 * flattening every row to `point`.
 *
 *   geo_precision 1  the source named the exact location        -> point
 *   geo_precision 2  coded to the nearest town ("near X")       -> locality
 *   geo_precision 3  only a region known; a provincial capital  -> region
 *
 * READ THIS BEFORE EXPECTING IT TO WORK. ACLED's free "Open" tier serves
 * AGGREGATED data only; event-level rows — the ones with coordinates — start at
 * the Research tier, which wants an academic or institutional email. An Open
 * key will authenticate and then answer without the rows this adapter is for.
 * That is the vendor's access model, not a bug here, and it is written down so
 * nobody spends an afternoon debugging an empty layer.
 *
 * AUTH HAS CHANGED. The old `key=` + `email=` query parameters are retired;
 * it is OAuth now — POST /oauth/token for an access token (24h, refresh 14d)
 * and a Bearer header. request() below still takes a finished token and stays
 * pure; the exchange that produces it lives in lib/probe/acled-token.ts and is
 * reached through `credentialExchange`. What goes in the env is the email and
 * password, because a 24-hour token pasted in by hand is a variable somebody
 * has to re-paste every morning.
 *
 * Docs: https://acleddata.com/api-documentation/acled-endpoint
 *       https://acleddata.com/knowledge-base/how-precise-are-the-coded-dates-and-locations/
 */

import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { GeoPrecision, RawProbeRow } from '../types';
import { acledAccessToken } from '../acled-token';

const HOST = 'acleddata.com';

interface AcledRow {
  event_id_cnty?: unknown;
  event_date?: unknown;
  event_type?: unknown;
  sub_event_type?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  geo_precision?: unknown;
  location?: unknown;
  country?: unknown;
  admin1?: unknown;
  notes?: unknown;
  fatalities?: unknown;
  source?: unknown;
  source_scale?: unknown;
  actor1?: unknown;
  actor2?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

/**
 * ACLED types these as decimals in its docs, but the legacy API serialised
 * every JSON value as a STRING. Parsed defensively rather than trusted, because
 * a row whose latitude is "12.34" must not become a row with no position.
 */
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * The publisher's precision grade, in our vocabulary.
 *
 * Anything outside 1-3 reads as `region` — the most cautious of the three —
 * rather than as `point`. An unrecognised grade is a reason to claim less, not
 * a reason to claim the most.
 */
export function acledPrecision(grade: unknown): GeoPrecision {
  switch (num(grade)) {
    case 1: return 'point';
    case 2: return 'locality';
    default: return 'region';
  }
}

export function requestAcled(plan: ProbePlan, credential: string): ProbeRequest {
  /* THE BASE URL IS /api/acled/read, NOT /acled/read.
     This read `new URL('/acled/read', ...)` and would have 404'd on the first
     real call with a perfectly good token — the kind of fault that reads as an
     authentication problem and sends somebody to check their credentials.
     ACLED's own documentation is explicit: every request starts
     https://acleddata.com/api/ and the endpoint is appended to it. */
  const url = new URL('/api/acled/read', `https://${HOST}`);
  url.searchParams.set('_format', 'json');
  url.searchParams.set('limit', String(Math.min(plan.limit, 500)));

  // ACLED filters by named country, not by box. A bbox scope still narrows the
  // answer after placement, in runLookup — this just avoids pulling the world
  // when the caller named somewhere.
  if (plan.scope.kind === 'place') url.searchParams.set('country', plan.scope.place);
  if (plan.topic) url.searchParams.set('event_type', plan.topic);
  if (plan.since) url.searchParams.set('event_date', plan.since.slice(0, 10));
  if (plan.since) url.searchParams.set('event_date_where', '>=');

  return {
    url: url.toString(),
    headers: { Authorization: `Bearer ${credential}`, Accept: 'application/json' },
  };
}

export function parseAcled(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of data as AcledRow[]) {
    if (!raw || typeof raw !== 'object') continue;

    const id = str(raw.event_id_cnty);
    if (id === null) continue;

    const lat = num(raw.latitude);
    const lng = num(raw.longitude);
    const where = str(raw.location);
    const country = str(raw.country);

    rows.push({
      id: `acled-${id}`,
      label: [str(raw.sub_event_type) ?? str(raw.event_type), where].filter(Boolean).join(' — ')
        || 'Recorded event',
      kind: (str(raw.event_type) ?? 'event').toLowerCase().replace(/\s+/g, '_'),
      /* ACLED names its sources in prose ("Reuters; local media"), not as
         links. There is no url to click through to, and building a search
         query pretending to be one would be a fabricated citation. */
      url: null,
      publisher: str(raw.source),
      at: str(raw.event_date),
      ...(lat !== null && lng !== null ? { position: { lat, lng } } : {}),
      // The publisher's own grading, honoured rather than flattened to `point`.
      precision: acledPrecision(raw.geo_precision),
      props: {
        acledGeoPrecision: num(raw.geo_precision),
        country,
        admin1: str(raw.admin1),
        location: where,
        fatalities: num(raw.fatalities),
        actor1: str(raw.actor1),
        actor2: str(raw.actor2),
        sourceScale: str(raw.source_scale),
        notes: str(raw.notes),
      },
    });
  }
  return rows;
}

export const acledProvider: ProbeProvider = {
  id: 'acled',
  catalogId: 'news_probe',
  /**
   * The PASSWORD, because that is the thing an operator can actually put in a
   * .env file — ACLED issues no key. It names what must be present for the
   * exchange below to be possible, so a missing credential still refuses by
   * name and still names a variable somebody can go and set.
   */
  credentialEnv: 'ACLED_PASSWORD',
  /** Email + password in, 24h Bearer token out. See lib/probe/acled-token.ts. */
  credentialExchange: () => acledAccessToken(),
  host: HOST,
  capability: {
    bbox: true,
    country: true,
    // `event_type` rather than free text: ACLED has a closed vocabulary and a
    // free-text search would quietly match nothing.
    query: true,
    needsTopic: false,
    since: true,
    maxPerCall: 500,
  },
  geoTier: 'native',
  /* The BEST this provider may claim. An individual row is capped down from
     here by its own geo_precision, never up — see acledPrecision and
     geo.ts cappedPrecision. */
  precision: 'point',
  quota: {
    perDay: 10,
    note: 'ACLED does not document row caps, monthly quotas or rate limits publicly and directs users to contact its access team. The Open tier serves aggregated data only; event-level rows need Research access or above. This ceiling is our own conservative guard, not a figure read from the vendor.',
  },
  timeoutMs: 25_000,
  // ACLED publishes weekly; six hours is far more often than it changes and
  // still lets a correction show up the same day.
  ttlMs: 6 * 60 * 60_000,
  request: requestAcled,
  parse: parseAcled,
};

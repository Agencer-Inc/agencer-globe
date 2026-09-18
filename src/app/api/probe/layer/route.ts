import { NextRequest } from 'next/server';
import { jsonUtf8 } from '@/lib/json-utf8';
import { chooseProvider, planLookup, runLookup } from '@/lib/probe/lookup';
import { fetchProbeBody } from '@/lib/probe/fetch-body';
import { parseParams, paramsQuery } from '@/lib/probe/params';
import { probeDoorEnabled, PROBE_DOOR_FLAG } from '@/lib/probe/settings';
import { earthServerEnabled, EARTH_SERVER_FLAG, USER_HEADER } from '@/lib/earth/settings';
import type { ProbeProvider } from '@/lib/probe/provider';
import type { ProbeRefusal } from '@/lib/probe/types';

/**
 * OSIRIS — the pane's way into a parameterised layer.
 *
 *   GET /api/probe/layer?provider=gdelt&place=paris
 *   GET /api/probe/layer?provider=gdelt&bbox=19.7,49.9,20.2,50.2&topic=flood
 *
 * A GET, and shaped like the app's other layer routes (`{ items }`), because
 * the generic paint path fetches a row's `appRoute` with fetchEndpoint and
 * reads one array off the body. The lookup door is a POST with a different
 * envelope and a different audience — this is the pane's door, that one is the
 * brain's, and both plan and run through the same two functions so they cannot
 * answer differently.
 *
 * WHO THE CALLER IS, SAID OUT LOUD. Every earth door names its user, and this
 * fork has no browser identity to name: the pane is an anonymous page. Rather
 * than sending `anonymous` and having the planner refuse, this route identifies
 * itself as PANE_USER and the honesty sits here in the open. What actually
 * bounds spending is not identity but the per-provider day ledger in budget.ts,
 * which this path shares with every other caller. A deployment that needs real
 * per-user accounting must put it in front of this route.
 */

/** The caller name this route uses. Not a person; a door saying which door it is. */
export const PANE_USER = 'osiris-pane';

/** Long enough for geosearch's own Photon-plus-Nominatim pair and its merge. */
const GEOCODE_TIMEOUT_MS = 20_000;

/**
 * Turn a typed place name into a box, using the geocoder this app already has.
 *
 * WHY THIS IS HERE AT ALL. planLookup resolves a place against
 * lib/earth/places.ts, which is FIVE hand-typed boxes — paris, tokyo, japan,
 * ankara, istanbul. That is right for the planner: it is synchronous, it never
 * touches the network, and a fuzzy index behind it would make "Springfield"
 * silently one of forty Springfields. But it meant the panel refused every
 * other place on earth. Measured from one session's log:
 *
 *   ?provider=worldnews&place=Poland  400
 *   ?provider=newsdata&place=warsaw   400
 *   ?provider=currents&place=japan    200   (one of the five)
 *   ?provider=gdelt&place=JP          400
 *
 * — an operator typing real place names into a box that advertises "Ask about a
 * place" and being told five of them exist.
 *
 * So the NAME is resolved here, on a door a person rings deliberately, exactly
 * as the brain resolves one before calling the lookup door: geocode, take a
 * box, send the box. The planner stays synchronous and unfuzzy; the five hand
 * rows stay the reviewed shortcuts they were written to be, and are tried first
 * so a demo place never depends on an upstream.
 *
 * Returns null when the geocoder answered and knew nothing — a real "no such
 * place" — and throws when it could not be reached, because those are different
 * facts and the caller refuses them differently.
 */
async function geocodeToBbox(name: string, origin: string): Promise<[number, number, number, number] | null> {
  const res = await fetch(
    `${origin}/api/geosearch?q=${encodeURIComponent(name)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS) },
  );
  if (!res.ok) throw new Error(`the geocoder answered ${res.status}`);

  const data = await res.json() as { results?: { bbox?: number[]; lat?: number; lng?: number }[] };
  const hit = Array.isArray(data.results) ? data.results[0] : undefined;
  if (!hit) return null;

  // A box the publisher drew is the honest answer. Where one was not published,
  // a small square around the point is the same fallback the resolve door's
  // candidates carry, and it is marked `derived` there for the same reason.
  if (Array.isArray(hit.bbox) && hit.bbox.length === 4 && hit.bbox.every(Number.isFinite)) {
    return hit.bbox as [number, number, number, number];
  }
  if (typeof hit.lat === 'number' && typeof hit.lng === 'number') {
    const pad = 0.15; // ~15km, wide enough that a city's news is inside it
    return [hit.lng - pad, hit.lat - pad, hit.lng + pad, hit.lat + pad];
  }
  return null;
}

const REFUSAL_STATUS: Record<ProbeRefusal, number> = {
  anonymous: 401,
  malformed: 400,
  place_unknown: 400,
  unknown_provider: 400,
  capability_unsupported: 400,
  topic_required: 400,
  no_credential: 503,
  quota_exhausted: 429,
  provider_timeout: 504,
  provider_unavailable: 502,
};

function credential(provider: ProbeProvider): string | Promise<string> {
  if (provider.credentialEnv === null) return '';
  // One vendor's credential is not in the env: it is a token exchanged for what
  // IS in the env. See ProbeProvider.credentialExchange.
  if (provider.credentialExchange) return provider.credentialExchange();
  return process.env[provider.credentialEnv]?.trim() ?? '';
}

function shut(flag: string, detail: string) {
  return jsonUtf8(
    { ok: false, refusal: 'disabled', detail, flag, items: [], timestamp: new Date().toISOString() },
    { status: 503 },
  );
}

export async function GET(request: NextRequest) {
  if (!earthServerEnabled()) {
    return shut(EARTH_SERVER_FLAG, `Earth server is off. Set ${EARTH_SERVER_FLAG}=1 to arm it.`);
  }
  if (!probeDoorEnabled()) {
    return shut(PROBE_DOOR_FLAG, `The asking door is off. Set ${PROBE_DOOR_FLAG}=1 to arm it.`);
  }

  const search = request.nextUrl.searchParams;
  const params = parseParams(search);
  const limit = Number(search.get('limit'));

  const base = {
    // Omitted means "you choose" — see chooseProvider. The pane always names
    // one (its source list is the choice), so this is for any other caller.
    provider: search.get('provider') ?? undefined,
    bbox: params.bbox ?? undefined,
    country: params.country ?? undefined,
    topic: params.topic ?? undefined,
    since: params.since ?? undefined,
    limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
  };
  // A header wins when something upstream did name a user; otherwise the route
  // names itself. See the note at the top of this file.
  const ctx = { userId: request.headers.get(USER_HEADER) || PANE_USER };

  let withProvider = base;
  if (!base.provider) {
    const chosen = chooseProvider({ ...base, place: params.place ?? undefined }, ctx);
    if ('provider' in chosen) withProvider = { ...base, provider: chosen.provider.id };
  }

  let planned = planLookup({ ...withProvider, place: params.place ?? undefined }, ctx);

  /* THE FIVE HAND ROWS ARE A SHORTCUT, NOT THE WHOLE EARTH.
     planLookup knows paris, tokyo, japan, ankara and istanbul, and refuses
     everything else by name. That is correct for a synchronous planner — see
     geocodeToBbox above — but on this door it meant an operator typing "Poland"
     into a box labelled "ask about a place" was told Poland does not exist. So
     a place the table does not hold is geocoded here and sent on as a BOX,
     which is what the brain already does before calling the other door. */
  if (!planned.ok && planned.refusal === 'place_unknown' && params.place) {
    try {
      const bbox = await geocodeToBbox(params.place, request.nextUrl.origin);
      if (bbox) {
        planned = planLookup({ ...withProvider, bbox }, ctx);
      } else {
        return jsonUtf8(
          {
            ok: false,
            refusal: 'place_unknown',
            detail: `the geocoder has no place called ${JSON.stringify(params.place)}`,
            items: [],
            timestamp: new Date().toISOString(),
          },
          { status: 400 },
        );
      }
    } catch (error) {
      /* Could-not-ask, which is not the same fact as no-such-place and must not
         be reported as one — the whole reason /api/geosearch now answers 504
         rather than 200-with-nothing. */
      return jsonUtf8(
        {
          ok: false,
          refusal: 'provider_timeout',
          detail: `could not resolve ${JSON.stringify(params.place)}: ${error instanceof Error ? error.message : String(error)}`,
          items: [],
          timestamp: new Date().toISOString(),
        },
        { status: 504 },
      );
    }
  }

  if (!planned.ok) {
    // `items: []` on every path, so the paint effect reads an empty layer
    // rather than undefined and the map simply shows nothing.
    return jsonUtf8(
      { ...planned, items: [], timestamp: new Date().toISOString() },
      { status: REFUSAL_STATUS[planned.refusal] ?? 400 },
    );
  }

  const outcome = await runLookup(planned.plan, { fetchBody: fetchProbeBody, credential });
  if (!outcome.ok) {
    return jsonUtf8(
      { ...outcome, items: [], timestamp: new Date().toISOString() },
      { status: REFUSAL_STATUS[outcome.refusal] ?? 502 },
    );
  }

  return jsonUtf8(
    {
      ...outcome,
      // Echoed so a reader can see which question this answer belongs to —
      // the pane can have a stale request in flight when the user retypes.
      query: paramsQuery(params),
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

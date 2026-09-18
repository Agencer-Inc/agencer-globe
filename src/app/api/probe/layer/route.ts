import { NextRequest } from 'next/server';
import { jsonUtf8 } from '@/lib/json-utf8';
import { chooseProvider, planLookup, runLookup } from '@/lib/probe/lookup';
import { resolvePlaceName, GeocoderUnreachable, type ResolvedPlace } from '@/lib/probe/resolve-place';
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
     planLookup knows paris, tokyo, japan, ankara and istanbul and refuses every
     other name — correct for a synchronous planner, and not the earth. A place
     the table does not hold is geocoded and sent on as a BOX. See
     lib/probe/resolve-place.ts, which both doors share so they cannot disagree
     about how wide the world is. */
  let resolvedPlace: ResolvedPlace | null = null;
  if (!planned.ok && planned.refusal === 'place_unknown' && params.place) {
    try {
      resolvedPlace = await resolvePlaceName(params.place, request.nextUrl.origin);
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

    if (!resolvedPlace) {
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
    planned = planLookup({ ...withProvider, bbox: resolvedPlace.bbox }, ctx);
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

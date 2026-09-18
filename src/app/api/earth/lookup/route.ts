import { NextRequest } from 'next/server';
import { jsonUtf8 } from '@/lib/json-utf8';
import { chooseProvider, planLookup, runLookup } from '@/lib/probe/lookup';
import { resolvePlaceName, type ResolvedPlace } from '@/lib/probe/resolve-place';
import { fetchProbeBody } from '@/lib/probe/fetch-body';
import { PROBE_PROVIDERS } from '@/lib/probe/registry';
import { earthServerEnabled, EARTH_SERVER_FLAG, USER_HEADER } from '@/lib/earth/settings';
import { PROBE_DOOR_FLAG, probeDoorEnabled } from '@/lib/probe/settings';
import type { ProbeProvider } from '@/lib/probe/provider';
import type { ProbeRefusal } from '@/lib/probe/types';

/**
 * OSIRIS earth server — the asking door.
 *
 *   POST /api/earth/lookup
 *     headers: x-osiris-user: <id>
 *     body:    { provider, place? | bbox?, topic?, since?, limit? }
 *
 * THE SENTENCE THAT SEPARATES THIS DOOR FROM THE QUERY DOOR:
 *
 *   /api/earth/query   answers from what we already hold.  Free. Never fetches.
 *   /api/earth/lookup  spends a request to find out.       Metered. May fetch.
 *
 * The query door's "never fetches on the request path" is not a detail — it is
 * what makes planQuery a pure function and what makes that door safe to hand to
 * a model that may call it in a loop. A `fetchIfCold` option there would turn
 * one route into two routes with one name, and every test pinning the invariant
 * would become a test of a default. So this is a separate door, with a separate
 * flag, a disjoint refusal vocabulary, and its own budget.
 *
 * TWO FLAGS, DELIBERATELY. Arming the ambient scheduler and arming paid
 * outbound calls are different decisions an operator makes on different days,
 * so NEXT_PUBLIC_EARTH_SERVER=1 alone does not open this door.
 */

const REFUSAL_STATUS: Record<ProbeRefusal, number> = {
  anonymous: 401,
  malformed: 400,
  place_unknown: 400,
  unknown_provider: 400,
  capability_unsupported: 400,
  topic_required: 400,
  no_credential: 503,
  // 429, not 400: the request was fine, there is simply no allowance left. A
  // caller that reads 4xx as "fix your request" would otherwise retry forever.
  quota_exhausted: 429,
  provider_timeout: 504,
  provider_unavailable: 502,
};

function shut(flag: string, detail: string) {
  return jsonUtf8(
    { ok: false, refusal: 'disabled', detail, flag, timestamp: new Date().toISOString() },
    { status: 503 },
  );
}

function credential(provider: ProbeProvider): string | Promise<string> {
  if (provider.credentialEnv === null) return '';
  // One vendor's credential is not in the env: it is a token exchanged for what
  // IS in the env. See ProbeProvider.credentialExchange.
  if (provider.credentialExchange) return provider.credentialExchange();
  return process.env[provider.credentialEnv]?.trim() ?? '';
}

export async function POST(request: NextRequest) {
  if (!earthServerEnabled()) {
    return shut(EARTH_SERVER_FLAG, `Earth server is off. Set ${EARTH_SERVER_FLAG}=1 to arm it.`);
  }
  if (!probeDoorEnabled()) {
    return shut(
      PROBE_DOOR_FLAG,
      `The asking door is off. Set ${PROBE_DOOR_FLAG}=1 to arm it. ` +
        'It is separate from the earth server flag because it spends metered upstream calls.',
    );
  }

  const headerUser = request.headers.get(USER_HEADER);

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    // null, [], 42 and "hi" are all valid JSON and none has a .provider to read.
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('body is not a JSON object');
    }
    body = parsed as Record<string, unknown>;
  } catch {
    // A body we cannot read is still no excuse for answering a stranger.
    if (headerUser === null || headerUser.trim() === '') {
      return jsonUtf8(
        {
          ok: false,
          refusal: 'anonymous',
          detail: 'This door names its caller. Send a user id; anonymous lookups are refused.',
          timestamp: new Date().toISOString(),
        },
        { status: 401 },
      );
    }
    return jsonUtf8(
      { ok: false, refusal: 'malformed', detail: 'Body must be a JSON object.', timestamp: new Date().toISOString() },
      { status: 400 },
    );
  }

  const userId = headerUser ?? (typeof body.userId === 'string' ? body.userId : null);

  /* A CALLER THAT DOES NOT NAME A SOURCE DOES NOT GET ONE PICKED FOR IT BADLY.
     The brain used to choose, and could not: it cannot see which provider is
     warm on this server, which has a key on this deployment, or which can
     express the scope. Asking about Warsaw, it chose gdelt while the pane was
     holding a fresh worldnews answer for exactly that box — a different cache
     key, so a twenty-five second fetch for something already in hand.

     Naming one still pins it, because "what does ACLED say" is a real question
     and must not be quietly answered by something else. */
  let input = body;
  if (typeof body.provider !== 'string' || body.provider.trim() === '') {
    const chosen = chooseProvider(body, { userId });
    if (!('provider' in chosen)) {
      return jsonUtf8(
        { ...chosen, timestamp: new Date().toISOString() },
        { status: REFUSAL_STATUS[chosen.refusal] ?? 400 },
      );
    }
    input = { ...body, provider: chosen.provider.id };
  }

  let planned = planLookup(input, { userId });

  /* A PLACE NAME IS RESOLVED HERE, NOT BY THE CALLER.
     The brain used to do this itself: POST /api/earth/resolve, read the
     candidates, pick one, then POST here with the box. Two round trips for one
     question — and the pane door already geocoded while this one still did not,
     so the same server answered "Warsaw" for the panel and refused it for the
     brain. Same server, same name, two answers.

     Now the name comes straight here and the globe does the whole path. Which
     one it picked rides back on the answer, so a caller can say "Warsaw,
     Masovian Voivodeship" rather than implying there was only one Warsaw. */
  let resolvedPlace: ResolvedPlace | null = null;
  if (!planned.ok && planned.refusal === 'place_unknown' && typeof body.place === 'string') {
    try {
      resolvedPlace = await resolvePlaceName(body.place, request.nextUrl.origin);
    } catch (error) {
      // Could-not-ask is not no-such-place, and reporting it as one is how a
      // slow geocoder became "nothing on earth matched New York".
      return jsonUtf8(
        {
          ok: false,
          refusal: 'provider_timeout',
          detail: `could not resolve ${JSON.stringify(body.place)}: ${error instanceof Error ? error.message : String(error)}`,
          timestamp: new Date().toISOString(),
        },
        { status: 504 },
      );
    }
    if (resolvedPlace) {
      planned = planLookup({ ...input, place: undefined, bbox: resolvedPlace.bbox }, { userId });
    }
  }

  if (!planned.ok) {
    return jsonUtf8(
      { ...planned, timestamp: new Date().toISOString() },
      { status: REFUSAL_STATUS[planned.refusal] ?? 400 },
    );
  }

  const outcome = await runLookup(planned.plan, { fetchBody: fetchProbeBody, credential });
  if (!outcome.ok) {
    return jsonUtf8(
      { ...outcome, timestamp: new Date().toISOString() },
      { status: REFUSAL_STATUS[outcome.refusal] ?? 502 },
    );
  }

  return jsonUtf8(
    {
      ...outcome,
      // Which place the name became, so a caller reports the one it got rather
      // than implying the name was unambiguous.
      ...(resolvedPlace ? { resolvedPlace } : {}),
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/**
 * What this door can reach, and whether it could be called right now.
 *
 * Readable without spending anything, so "is the news layer going to work"
 * is answerable before someone burns a call finding out. It reports credential
 * PRESENCE, never a value.
 */
export async function GET() {
  if (!earthServerEnabled()) {
    return shut(EARTH_SERVER_FLAG, `Earth server is off. Set ${EARTH_SERVER_FLAG}=1 to arm it.`);
  }

  return jsonUtf8({
    ok: true,
    armed: probeDoorEnabled(),
    flag: PROBE_DOOR_FLAG,
    providers: PROBE_PROVIDERS.map(p => ({
      id: p.id,
      geoTier: p.geoTier,
      precision: p.precision,
      credentialEnv: p.credentialEnv,
      /* PRESENCE IS AN ENV READ, NEVER THE RESOLVER.
         credential() now performs ACLED's token exchange, which is a live
         network call to a vendor. Asking it here would make the one route that
         exists to be free — "is the news layer going to work?" — dial out to a
         vendor on every load, and would report "no credential" for an operator
         whose credentials are fine and whose token endpoint is merely slow.
         What this can honestly report is whether the variable is set. */
      credentialPresent: p.credentialEnv === null
        ? true
        : (process.env[p.credentialEnv]?.trim() ?? '') !== '',
      keyless: p.credentialEnv === null,
      /** True when the variable above is exchanged for something else before
       *  use, so a reader knows presence is necessary but not sufficient. */
      credentialExchanged: p.credentialExchange !== undefined,
      quota: p.quota,
      capability: p.capability,
    })),
    timestamp: new Date().toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

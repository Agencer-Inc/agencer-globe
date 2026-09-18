/**
 * OSIRIS probe — the lookup door's two halves.
 *
 *   planLookup   PURE. Validates, resolves the scope, computes the cache key,
 *                and returns either a refusal or a fully-determined plan.
 *   runLookup    IMPURE. Takes a plan, consults the cache, maybe spends a call.
 *
 * The split is copied from query.ts on purpose: planQuery is pure, which is why
 * its test file is 683 lines and touches no network. Everything that can be
 * decided without I/O is decided in the first half, including — and this is the
 * one that matters for a metered upstream — WHETHER TO SPEND A CALL AT ALL.
 * A quota check that lives inside the fetch path is a quota check you cannot
 * test without a fetch.
 */

import { bboxProblems, inBbox, resolvePlace, type Bbox } from '../earth/places';
import { budgetSpent, refundBudget, spendBudget } from './budget';
import { probeCached, peekProbe } from './probe-cache';
import { placeRows, bboxCentre, countryPoint, type Anchor } from './geo';
import { bboxToken, sinceBucket, topicToken } from './params';
import { providerById, providerCatalogRow, PROBE_PROVIDERS } from './registry';
import type { ProbePlan, ProbeProvider } from './provider';
import {
  refuse, type ProbeAnswer, type ProbeOutcome, type ProbeRefused, type ProbeScope,
} from './types';

/** The hard ceiling, the same number as the query door's. One rule, not two. */
export const PROBE_MAX_LIMIT = 50;
export const PROBE_DEFAULT_LIMIT = 25;

/** The longest topic this door will carry. Past this it is not a topic. */
export const MAX_TOPIC_LENGTH = 200;

export interface ProbeInput {
  provider?: unknown;
  place?: unknown;
  bbox?: unknown;
  /** ISO 3166-1 alpha-2. For upstreams that filter by country, not by area. */
  country?: unknown;
  topic?: unknown;
  since?: unknown;
  limit?: unknown;
}

export interface LookupContext {
  /** THE-GATE rule 3: the door names the user. Anonymous is refused by name. */
  userId?: string | null;
  now?: number;
  /** Injected so the pure half can refuse on quota without reading a clock or a ledger. */
  budgetSpent?: (providerId: string) => number;
  /** Injected so the pure half can refuse on a missing key without reading env. */
  hasCredential?: (provider: ProbeProvider) => boolean;
  /**
   * The provider table to resolve against. Defaults to the real one.
   *
   * Injected so the planner's rules can be pinned against providers built to
   * break one rule each, without those fixtures having to be real rows in the
   * shipping table — the same reason planQuery takes a context rather than
   * reaching for the catalogue directly.
   */
  providers?: readonly ProbeProvider[];
}

export type PlanOutcome = { ok: true; plan: ProbePlan } | ProbeRefused;

/**
 * The normalisation rules live in params.ts, which imports nothing, so the pane
 * and this door share ONE definition of "the same question" rather than each
 * writing its own. Re-exported here because this is where callers look for
 * them and because the pins were written against these names.
 */
export { topicToken, bboxToken, sinceBucket, paramsKey } from './params';

function scopeToken(scope: ProbeScope, bbox: Bbox | null): string {
  if (scope.kind === 'global') return 'global';
  if (scope.kind === 'place') return `place:${scope.place}`;
  if (scope.kind === 'country') return `country:${scope.country}`;
  return `bbox:${bboxToken(bbox!)}`;
}

/**
 * Validate and resolve, or refuse by name. No I/O, no clock beyond ctx.now.
 *
 * ORDER MATTERS AND IS PINNED. Quota is checked BEFORE credentials: a caller
 * who has run out of calls should be told that, not told their key is missing,
 * because the second is a thing they would go and try to fix.
 */
export function planLookup(input: ProbeInput, ctx: LookupContext = {}): PlanOutcome {
  const now = ctx.now ?? Date.now();

  if (!ctx.userId || String(ctx.userId).trim() === '') {
    return refuse('anonymous', 'this door names its caller; send the x-osiris-user header');
  }

  if (typeof input.provider !== 'string' || input.provider.trim() === '') {
    return refuse('malformed', 'provider must be a non-empty string');
  }
  const table = ctx.providers ?? PROBE_PROVIDERS;
  const provider = providerById(input.provider, table);
  if (!provider) {
    return refuse(
      'unknown_provider',
      `"${input.provider}" is not a provider this server has. Known: ` +
        (table.map(p => p.id).join(', ') || '(none configured)'),
    );
  }

  // ── scope ──────────────────────────────────────────────────────────────
  const named = [
    ['place', input.place],
    ['bbox', input.bbox],
    ['country', input.country],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');

  if (named.length > 1) {
    return refuse(
      'malformed',
      `name one scope, not ${named.length}: ${named.map(([k]) => k).join(' and ')} cannot all be the answer`,
    );
  }

  let scope: ProbeScope = { kind: 'global' };
  let bbox: Bbox | null = null;
  let country: string | null = null;

  if (input.bbox !== undefined && input.bbox !== null) {
    const problems = bboxProblems(input.bbox);
    if (problems.length) return refuse('malformed', problems.join('; '));
    bbox = input.bbox as Bbox;
    scope = { kind: 'bbox', bbox };
  } else if (input.country !== undefined && input.country !== null && input.country !== '') {
    if (typeof input.country !== 'string' || !/^[A-Za-z]{2}$/.test(input.country.trim())) {
      return refuse('malformed', 'country must be an ISO 3166-1 alpha-2 code, like PL or US');
    }
    country = input.country.trim().toUpperCase();
    const point = countryPoint(country);
    if (!point) {
      return refuse('place_unknown', `${country} is not a country this server has a point for`);
    }
    scope = { kind: 'country', country };
  } else if (input.place !== undefined && input.place !== null && input.place !== '') {
    if (typeof input.place !== 'string') {
      return refuse('malformed', 'place must be a string');
    }
    const resolved = resolvePlace(input.place);
    if (!resolved.ok) return refuse('place_unknown', resolved.detail);
    bbox = resolved.bbox;
    scope = { kind: 'place', place: resolved.key };
  }

  /* THE SCOPE MUST BE ONE THE UPSTREAM CAN ACTUALLY EXPRESS.
     Several of these providers filter only by country and cannot take a box at
     all. Asking one about a city box would fetch the world's news and then
     anchor it at that city — a global answer wearing a local label, which is a
     worse outcome than refusing. So a box-shaped question to a country-only
     provider is refused BY NAME, and the detail says what it would take. */
  if ((scope.kind === 'bbox' || scope.kind === 'place') && !provider.capability.bbox) {
    return refuse(
      'capability_unsupported',
      provider.capability.country
        ? `${provider.id} filters by country, not by area. Send country: "PL" instead of a place or bbox.`
        : `${provider.id} cannot be scoped at all; it answers globally only`,
    );
  }
  if (scope.kind === 'country' && !provider.capability.country) {
    return refuse(
      'capability_unsupported',
      `${provider.id} does not filter by country; send a place or a bbox instead`,
    );
  }

  // ── topic ──────────────────────────────────────────────────────────────
  let topic: string | null = null;
  if (input.topic !== undefined && input.topic !== null && input.topic !== '') {
    if (typeof input.topic !== 'string') return refuse('malformed', 'topic must be a string');
    if (input.topic.length > MAX_TOPIC_LENGTH) {
      return refuse('malformed', `topic is ${input.topic.length} characters; the cap is ${MAX_TOPIC_LENGTH}`);
    }
    if (!provider.capability.query) {
      return refuse('capability_unsupported', `${provider.id} does not accept free text`);
    }
    topic = topicToken(input.topic);
    if (topic === '') topic = null;
  }
  if (provider.capability.needsTopic && topic === null) {
    return refuse(
      'topic_required',
      `${provider.id} requires a topic; a topicless call would ask it for everything`,
    );
  }

  // ── since ──────────────────────────────────────────────────────────────
  let since: string | null = null;
  if (input.since !== undefined && input.since !== null && input.since !== '') {
    if (typeof input.since !== 'string') return refuse('malformed', 'since must be an ISO-8601 string');
    if (!provider.capability.since) {
      return refuse('capability_unsupported', `${provider.id} does not accept a from-date`);
    }
    const bucket = sinceBucket(input.since, now);
    if (!bucket) return refuse('malformed', `since ${JSON.stringify(input.since)} is not a past ISO-8601 instant`);
    since = bucket;
  }

  /* A VENDOR THAT REFUSES AN UNCONDITIONED QUESTION.
     Event Registry answers `{"error":"No valid conditions were provided in
     query part: {}"}` — HTTP 200, no rows — when a request carries no keyword,
     no location and no date. A world-news ask carries none of those by
     definition, so without this every global lookup came back empty and looked
     like quiet news rather than a rejected query.

     A date window is the cheapest condition that is true of every question, and
     it is filled HERE rather than in the adapter so request() stays pure: the
     clock is ctx.now, which a test injects. Providers that do not declare one
     are untouched. */
  if (since === null && provider.capability.minWindowDays !== undefined) {
    since = sinceBucket(
      new Date(now - provider.capability.minWindowDays * 86_400_000).toISOString(),
      now,
    );
  }

  // ── limit ──────────────────────────────────────────────────────────────
  let limitRequested = PROBE_DEFAULT_LIMIT;
  if (input.limit !== undefined && input.limit !== null) {
    if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 1) {
      return refuse('malformed', 'limit must be a positive whole number');
    }
    limitRequested = input.limit;
  }
  const limit = Math.min(limitRequested, PROBE_MAX_LIMIT);

  // ── spend gates, in the order a caller can act on ──────────────────────
  const spent = (ctx.budgetSpent ?? (id => budgetSpent(id, now)))(provider.id);
  if (spent >= provider.quota.perDay) {
    return refuse(
      'quota_exhausted',
      `${provider.id} has spent ${spent} of ${provider.quota.perDay} calls today. ` +
        `The vendor states: ${provider.quota.note}`,
    );
  }

  // A keyless provider has nothing to check. Skipped rather than defaulted to
  // "present", so a provider that DOES need a key can never pass this gate by
  // having forgotten to name its env var.
  if (provider.credentialEnv !== null) {
    const hasCredential = ctx.hasCredential
      ?? (p => Boolean(p.credentialEnv && process.env[p.credentialEnv]?.trim()));
    if (!hasCredential(provider)) {
      return refuse('no_credential', `${provider.credentialEnv} is not set, so ${provider.id} cannot be called`);
    }
  }

  const cacheKey = [
    'probe',
    provider.id,
    scopeToken(scope, bbox),
    topic ?? '-',
    since ?? '-',
    // A request for 10 is served from a cached 50, so the bucket is the ceiling
    // rather than the number asked for.
    String(limit),
  ].join(':');

  return {
    ok: true,
    plan: {
      provider,
      scope,
      bbox,
      country,
      topic,
      since,
      limit,
      limitRequested,
      cacheKey,
    },
  };
}

/** How the impure half reaches the network. Injected so tests never do. */
export interface LookupDeps {
  fetchBody: (request: { url: string; headers: Record<string, string> }, timeoutMs: number) => Promise<unknown>;
  /**
   * The finished credential for this provider.
   *
   * Allowed to be async because one vendor's credential is not a value sitting
   * in the env but a short-lived token obtained by presenting one — see
   * ProbeProvider.credentialExchange. Every other implementation stays a plain
   * synchronous env read and satisfies this unchanged.
   */
  credential: (provider: ProbeProvider) => string | Promise<string>;
  now?: number;
}

/**
 * Execute a plan: serve from cache, or spend one call and store what came back.
 *
 * The budget is spent HERE and not in planLookup, even though planLookup
 * refuses on it. The plan-time check is advisory and testable; this one is the
 * atomic decrement at the moment of spending, so two concurrent lookups that
 * both passed the advisory check cannot both spend the last call.
 */
export async function runLookup(plan: ProbePlan, deps: LookupDeps): Promise<ProbeOutcome> {
  const now = deps.now ?? Date.now();
  const { provider } = plan;

  const warm = peekProbe(plan.cacheKey, now);

  let fetched = false;
  let entry;
  try {
    entry = await probeCached(
      plan.cacheKey,
      provider.ttlMs,
      async () => {
        fetched = true;

        /* THE CREDENTIAL IS RESOLVED BEFORE THE LEDGER IS TOUCHED.
           For every vendor but one this is an env read and the order does not
           matter. ACLED issues no key: its credential is a token obtained by
           exchanging an email and password, which is itself a network call that
           can fail. Resolved first so a token endpoint having a bad morning
           cannot consume a unit of a quota it never reached the vendor to
           spend. Awaited because that exchange is async; the plain env reads
           are not, and `await` on a string is free. */
        const key = await deps.credential(provider);

        const gate = spendBudget(provider.id, provider.quota.perDay, now);
        if (!gate.ok) {
          throw Object.assign(new Error('quota exhausted while dispatching'), { probeRefusal: 'quota_exhausted' });
        }

        /* THE SPEND IS A RESERVATION UNTIL THE UPSTREAM ANSWERS.
           It is taken before the call on purpose — see the note above — but a
           call that times out or is refused at the socket was never served, so
           the vendor did not count it and neither should we. Released here so a
           bad afternoon upstream cannot silently drain a day's allowance
           without ever returning a row. Parsing is inside the guard too: a body
           we could not read still cost the vendor a call, and only a fetch that
           never landed is refunded. */
        let body: unknown;
        try {
          body = await deps.fetchBody(
            provider.request(plan, key),
            provider.timeoutMs,
          );
        } catch (e) {
          refundBudget(provider.id, now);
          throw e;
        }

        const { placed, unplaced } = placeRows(provider.parse(body), provider, anchorFor(plan));
        // Recorded under the same key as the rows, so a cache hit reports the
        // same honesty as the call that filled it rather than claiming none.
        unplacedByKey.set(plan.cacheKey, unplaced);

        // Narrow to the scope HERE, after placement, for two reasons. A source
        // that cannot filter upstream — GDELT hands over a whole 15-minute
        // window of the world — would otherwise answer a question about Krakow
        // with everything that happened anywhere. And even a source that does
        // filter upstream is entitled to return a row on the edge of the box.
        // The cache key already carries the bbox, so what is stored is what
        // this scope asked for.
        if (!plan.bbox) return placed;

        const inside = placed.filter(i => inBbox(i.lat, i.lng, plan.bbox!));
        /* HOW MANY FELL OUTSIDE, recorded rather than discarded.
           "No events in Krakow" and "1,842 events in this window, none of them
           within your box" are different facts, and a caller shown only an
           empty list will report the first when the second is true. It matters
           most for GDELT, whose window is the whole world: a city-sized box
           legitimately holds nothing most of the time. */
        outsideByKey.set(plan.cacheKey, placed.length - inside.length);
        return inside;
      },
      now,
    );
  } catch (e) {
    return refusalFor(e, provider.id);
  }

  const unplaced = unplacedByKey.get(plan.cacheKey) ?? [];
  const outsideScope = outsideByKey.get(plan.cacheKey) ?? 0;
  const matched = entry.items.length;
  const items = entry.items.slice(0, plan.limit);

  const answer: ProbeAnswer = {
    ok: true,
    provider: provider.id,
    scope: plan.scope,
    topic: plan.topic,
    since: plan.since,
    items,
    matched,
    returned: items.length,
    limit: plan.limit,
    limitRequested: plan.limitRequested,
    limitClamped: plan.limitRequested > PROBE_MAX_LIMIT,
    fromCache: !fetched && warm !== undefined,
    cacheAgeSeconds: fetched ? 0 : Math.round((now - entry.fetchedAt) / 1000),
    unplaced,
    outsideScope,
    provenance: provenanceFor(provider),
    budget: { spentToday: budgetSpent(provider.id, now), perDay: provider.quota.perDay },
  };
  return answer;
}

/**
 * Unplaced counts, keyed alongside the cache.
 *
 * Kept beside the cache rather than inside ProbeCacheEntry so probe-cache.ts
 * stays a cache of rows and nothing else. Same key, same lifetime in practice;
 * a miss here degrades to "no unplaced rows reported", never to a wrong count.
 */
const unplacedByKey = new Map<string, { count: number; reason: string }[]>();

/** Rows that placed fine but fell outside the asked-for scope. Same keying. */
const outsideByKey = new Map<string, number>();

function provenanceFor(provider: ProbeProvider) {
  // Imported lazily through the registry so this module does not pull the whole
  // catalogue into a type-only position.
  const row = providerCatalogRow(provider);
  return {
    source: row.source,
    licence: row.licence,
    sourceUrl: row.sourceUrl,
    quota: provider.quota.note,
  };
}

/**
 * Where a scoped provider's answer hangs on the map.
 *
 * Only meaningful for `scoped` sources; every other tier places its rows from
 * what they carry and ignores this. A global scope yields null, and aggregate()
 * then reports the rows unplaced rather than dropping them on [0,0].
 */
function anchorFor(plan: ProbePlan): Anchor | null {
  // A country-scoped answer hangs at that country's marker point, which is
  // honest at `scope` precision: the rows concern the country, and the marker
  // says the country rather than pretending to a street.
  if (plan.scope.kind === 'country') {
    const point = countryPoint(plan.scope.country);
    return point ? { ...point, label: plan.scope.country } : null;
  }
  if (!plan.bbox) return null;
  const centre = bboxCentre(plan.bbox);
  const label = plan.scope.kind === 'place' ? plan.scope.place : 'the area searched';
  return { ...centre, label };
}

/**
 * WHAT A DEADLINE LOOKS LIKE IN WORDS, WHICH IS NOT THE WORD "TIMEOUT".
 *
 * This was `/abort|timeout/i`, and it had never once matched. Nothing in this
 * codebase writes "timeout" in an error: lib/gdeltEvents says "<url> timed out
 * after 12000ms", lib/httpJson says "Upstream timed out", and Node itself
 * raises ETIMEDOUT and ECONNRESET. Every real deadline therefore fell through
 * to provider_unavailable, and the door answered 502 — "this provider is
 * broken" — for an upstream that was merely slow. The operator reads those
 * differently and retries them differently.
 *
 * Kept as a spelled-out alternation rather than a loose /tim/ so that a
 * provider legitimately named something time-ish cannot be read as a deadline.
 */
const TIMEOUT_MESSAGE = /\babort|timed?[\s_-]*out|timeout|ETIMEDOUT|ESOCKETTIMEDOUT|ECONNRESET/i;

/**
 * ── WHICH SOURCE TO ASK, WHEN THE CALLER DID NOT SAY ──
 *
 * THE FAULT THIS WAS CUT FOR, read across two logs. The pane had already
 * fetched worldnews for Warsaw and drawn it. The operator hid the layer and
 * asked the brain about Warsaw. The brain picked `gdelt` — because its tool
 * description told it to — which is a DIFFERENT cache key, so nothing was warm,
 * so the globe spent twenty-five seconds pulling a fresh world export to answer
 * a question it had already answered. The brain gave up at its own timeout and
 * reported the globe unreachable, while the globe was busy answering.
 *
 * The caller was never in a position to choose well. It cannot see which
 * provider is warm, which has a key on this deployment, or which can express the
 * scope it is asking about — all three live here. So a caller that does not
 * insist on a source no longer picks one, and this does:
 *
 *   1. ALREADY IN HAND. Every candidate is planned — planning is pure and free —
 *      and its cache probed. A warm answer is returned by whichever provider
 *      holds it, at no cost and no latency, which is the whole point.
 *   2. FREE BEFORE PAID. Then a keyless source, so an unconfigured rig still
 *      answers and no allowance is spent finding that out.
 *   3. POSITIONED BEFORE SCOPED. Then a source that says where a thing happened
 *      over one that only says which area it concerns — a pin is worth more than
 *      a marker, and the tiers already record which is which.
 *
 * A caller that DOES name a provider still gets exactly that one: "what does
 * ACLED say" is a real question and this must not quietly answer a different
 * one.
 */
export interface ProviderChoice {
  provider: ProbeProvider;
  /** True when this provider's answer is already cached for this question. */
  warm: boolean;
}

export function chooseProvider(
  input: Omit<ProbeInput, 'provider'>,
  ctx: LookupContext = {},
): ProviderChoice | ProbeRefused {
  const now = ctx.now ?? Date.now();
  const table = ctx.providers ?? PROBE_PROVIDERS;
  const hasCredential = ctx.hasCredential
    ?? (p => p.credentialEnv === null || Boolean(process.env[p.credentialEnv]?.trim()));

  const usable: { provider: ProbeProvider; plan: ProbePlan }[] = [];
  let lastRefusal: ProbeRefused | null = null;

  for (const provider of table) {
    // Planning is pure: it spends nothing and answers "could this provider even
    // be asked this question", which is precisely what has to be known first.
    const planned = planLookup({ ...input, provider: provider.id }, ctx);
    if (!planned.ok) {
      // Kept so a caller for whom NOTHING works is told why by a real refusal
      // rather than a shrug. A capability mismatch is the useful one to report.
      if (planned.refusal !== 'no_credential' || lastRefusal === null) lastRefusal = planned;
      continue;
    }
    if (!hasCredential(provider)) continue;
    usable.push({ provider, plan: planned.plan });
  }

  if (usable.length === 0) {
    return lastRefusal ?? refuse(
      'capability_unsupported',
      'no configured provider can answer that question: check the scope, the topic, and which keys this deployment has',
    );
  }

  // 1. Anything already in hand, whoever holds it.
  for (const { provider, plan } of usable) {
    if (peekProbe(plan.cacheKey, now)) return { provider, warm: true };
  }

  // 2 and 3. Free first, then positioned, then whatever is left — a stable
  // order so the same question does not wander between sources run to run.
  const rank = (p: ProbeProvider): number => {
    if (p.credentialEnv === null) return 0;
    if (p.geoTier === 'native') return 1;
    if (p.geoTier === 'region' || p.geoTier === 'entity') return 2;
    return 3; // scoped: one marker for the area, which is the weakest answer
  };
  const best = [...usable].sort((a, b) => rank(a.provider) - rank(b.provider))[0]!;
  return { provider: best.provider, warm: false };
}

function refusalFor(e: unknown, providerId: string): ProbeRefused {
  const tagged = (e as { probeRefusal?: string } | null)?.probeRefusal;
  if (tagged === 'quota_exhausted') {
    return refuse('quota_exhausted', `${providerId} ran out of calls while dispatching`);
  }
  const message = e instanceof Error ? e.message : String(e);
  if (TIMEOUT_MESSAGE.test(message)) {
    return refuse('provider_timeout', `${providerId} did not answer in time: ${message}`);
  }
  return refuse('provider_unavailable', `${providerId} failed: ${message}`);
}

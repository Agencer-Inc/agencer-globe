import { describe, it, expect, beforeEach } from 'vitest';
import {
  planLookup, runLookup, chooseProvider, topicToken, bboxToken, sinceBucket,
  PROBE_MAX_LIMIT, PROBE_DEFAULT_LIMIT, MAX_TOPIC_LENGTH,
  type LookupContext, type LookupDeps, type ProbeInput,
} from './lookup';
import type { ProbeCapability, ProbeProvider } from './provider';
import { PROBE_REFUSALS } from './types';
import { explain, fetchProbeBody, MAX_ERROR_BODY } from './fetch-body';
import { budgetSpent, resetBudget } from './budget';
import { clearProbeCache } from './probe-cache';

const NOW = Date.parse('2026-09-17T12:00:00Z');

const provider = (over: Partial<ProbeProvider> = {}): ProbeProvider => ({
  id: 'fake_news',
  catalogId: 'power_plants',
  credentialEnv: 'FAKE_KEY',
  host: 'fake.example',
  capability: { bbox: true, country: true, query: true, needsTopic: false, since: true, maxPerCall: 100 },
  geoTier: 'native',
  precision: 'point',
  quota: { perDay: 50, note: 'Free tier, as the vendor states it.' },
  timeoutMs: 8_000,
  ttlMs: 600_000,
  request: () => ({ url: 'https://fake.example/', headers: {} }),
  parse: () => [],
  ...over,
});

const caps = (over: Partial<ProbeCapability>): Partial<ProbeProvider> => ({
  capability: {
    bbox: true, country: true, query: true, needsTopic: false, since: true, maxPerCall: 100,
    ...over,
  },
});

const ctx = (over: Partial<LookupContext> = {}): LookupContext => ({
  userId: 'adrian',
  now: NOW,
  providers: [provider()],
  budgetSpent: () => 0,
  hasCredential: () => true,
  ...over,
});

const plan = (input: ProbeInput = {}, over: Partial<LookupContext> = {}) =>
  planLookup({ provider: 'fake_news', ...input }, ctx(over));

/** The refusal name, or a readable failure when the call unexpectedly succeeded. */
const refusalOf = (outcome: ReturnType<typeof planLookup>) =>
  outcome.ok ? `(succeeded, expected a refusal)` : outcome.refusal;

describe('normalisation, which is what makes the cache hit', () => {
  /* "News Krakow" and "krakow news" are the same question. Sorting is what
     makes word order stop mattering, which is the common case when a model
     rephrases between turns. */
  it('reads two spellings of one question as one topic', () => {
    expect(topicToken('News Krakow')).toBe(topicToken('krakow news'));
    expect(topicToken('  Krakow   NEWS  ')).toBe('krakow news');
    expect(topicToken('news news krakow')).toBe('krakow news');
  });

  /* Unrounded, a box derived from a camera position differs on every pixel of
     pan: every key unique, no hit ever, and a bill that scales with the mouse. */
  it('rounds a bbox to about a kilometre so panning does not mint new keys', () => {
    expect(bboxToken([1.80001, 48.50002, 3.0, 49.2])).toBe(bboxToken([1.8, 48.5, 3.0, 49.2]));
    expect(bboxToken([1.8, 48.5, 3.0, 49.2])).toBe('1.80,48.50,3.00,49.20');
  });

  /* A model sending `now - 24h` every turn would otherwise mint a key every
     second and never hit the cache once. */
  it('floors an instant to the hour', () => {
    expect(sinceBucket('2026-09-17T11:59:59Z', NOW)).toBe('2026-09-17T11:00:00.000Z');
    expect(sinceBucket('2026-09-17T11:00:01Z', NOW)).toBe(sinceBucket('2026-09-17T11:59:59Z', NOW));
  });

  it('reads a future or unparseable instant as no instant at all', () => {
    expect(sinceBucket('2026-09-18T00:00:00Z', NOW)).toBeNull();
    expect(sinceBucket('not a date', NOW)).toBeNull();
  });
});

describe('planLookup refusals', () => {
  /* THE-GATE rule 3: every door names its user. */
  it('refuses anonymous by name', () => {
    expect(refusalOf(plan({}, { userId: null }))).toBe('anonymous');
    expect(refusalOf(plan({}, { userId: '   ' }))).toBe('anonymous');
  });

  it('refuses a provider it does not have, and lists the ones it does', () => {
    const out = planLookup({ provider: 'nope' }, ctx());
    expect(refusalOf(out)).toBe('unknown_provider');
    if (out.ok) return;
    expect(out.detail).toContain('fake_news');
  });

  it('refuses a missing or non-string provider as malformed', () => {
    for (const bad of [undefined, null, '', 42, {}]) {
      expect(refusalOf(planLookup({ provider: bad }, ctx())), JSON.stringify(bad)).toBe('malformed');
    }
  });

  /* Copied verbatim from the query door's rule: two scopes cannot both be the
     answer. A door that silently preferred one would answer a question nobody
     asked. */
  it('refuses place and bbox together', () => {
    expect(refusalOf(plan({ place: 'paris', bbox: [1, 2, 3, 4] }))).toBe('malformed');
  });

  it('refuses a bbox that is not four sane numbers, naming what is wrong', () => {
    const out = plan({ bbox: [1, 2, 3] });
    expect(refusalOf(out)).toBe('malformed');
    if (out.ok) return;
    expect(out.detail).toContain('four');
  });

  /* The place table is five hand-typed boxes. Anything else refuses by name and
     points at the resolve door — never fuzzy, never nearest. */
  it('refuses a place the server does not know, and says how to fix it', () => {
    const out = plan({ place: 'krakow' });
    expect(refusalOf(out)).toBe('place_unknown');
    if (out.ok) return;
    expect(out.detail).toContain('/api/earth/resolve');
  });

  it('refuses a scope a provider cannot express', () => {
    const globalOnly = provider(caps({ bbox: false, country: false }));
    expect(refusalOf(plan({ place: 'paris' }, { providers: [globalOnly] })))
      .toBe('capability_unsupported');
  });

  it('refuses free text to a provider that does not take it', () => {
    const noQuery = provider(caps({ query: false, needsTopic: false }));
    expect(refusalOf(plan({ topic: 'flooding' }, { providers: [noQuery] })))
      .toBe('capability_unsupported');
  });

  it('refuses a from-date to a provider that does not window', () => {
    const noSince = provider(caps({ since: false }));
    expect(refusalOf(plan({ since: '2026-09-17T00:00:00Z' }, { providers: [noSince] })))
      .toBe('capability_unsupported');
  });

  /* The flag that stops a model spending a call on "give me everything". */
  it('refuses a topicless call to a provider that requires one', () => {
    const needsTopic = provider(caps({ needsTopic: true, query: true }));
    const out = plan({}, { providers: [needsTopic] });
    expect(refusalOf(out)).toBe('topic_required');
    if (out.ok) return;
    expect(out.detail).toContain('everything');
  });

  it('refuses a topic longer than the cap, saying both numbers', () => {
    const out = plan({ topic: 'x'.repeat(MAX_TOPIC_LENGTH + 1) });
    expect(refusalOf(out)).toBe('malformed');
    if (out.ok) return;
    expect(out.detail).toContain(String(MAX_TOPIC_LENGTH));
  });

  it('refuses a limit that is not a positive whole number', () => {
    for (const bad of [0, -1, 2.5, 'ten', {}]) {
      expect(refusalOf(plan({ limit: bad })), JSON.stringify(bad)).toBe('malformed');
    }
  });

  it('refuses a missing credential, naming the env var to set', () => {
    const out = plan({}, { hasCredential: () => false });
    expect(refusalOf(out)).toBe('no_credential');
    if (out.ok) return;
    expect(out.detail).toContain('FAKE_KEY');
  });

  it('refuses once the ceiling is reached, quoting the vendor', () => {
    const out = plan({}, { budgetSpent: () => 50 });
    expect(refusalOf(out)).toBe('quota_exhausted');
    if (out.ok) return;
    expect(out.detail).toContain('50');
    expect(out.detail).toContain('Free tier, as the vendor states it.');
  });

  /* PIN PROBE-ORDER: quota is checked BEFORE credentials. A caller who has run
     out of calls must be told that — not told their key is missing, which is a
     thing they would go and try to fix. */
  it('PIN PROBE-ORDER: reports quota before a missing credential', () => {
    expect(refusalOf(plan({}, { budgetSpent: () => 50, hasCredential: () => false })))
      .toBe('quota_exhausted');
  });

  /* PIN PROBE-COST: nothing in the pure half may touch the network, and the
     spend gates must both be reachable without one. */
  it('PIN PROBE-COST: refuses on quota without ever consulting the credential', () => {
    let asked = false;
    plan({}, { budgetSpent: () => 50, hasCredential: () => { asked = true; return true; } });
    expect(asked).toBe(false);
  });
});

describe('planLookup plans', () => {
  it('defaults to a global scope with no topic and the default limit', () => {
    const out = plan();
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.plan.scope).toEqual({ kind: 'global' });
    expect(out.plan.topic).toBeNull();
    expect(out.plan.limit).toBe(PROBE_DEFAULT_LIMIT);
  });

  it('resolves a known place to its box and its normalised key', () => {
    const out = plan({ place: 'Paris' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.plan.scope).toEqual({ kind: 'place', place: 'paris' });
    expect(out.plan.bbox).toEqual([1.8, 48.5, 3.0, 49.2]);
  });

  it('clamps the limit and says it clamped, rather than refusing', () => {
    const out = plan({ limit: 500 });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.plan.limit).toBe(PROBE_MAX_LIMIT);
    expect(out.plan.limitRequested).toBe(500);
  });

  it('is pure: the same input twice gives byte-identical output', () => {
    const a = plan({ place: 'paris', topic: 'Flooding News', since: '2026-09-17T09:30:00Z' });
    const b = plan({ place: 'paris', topic: 'news flooding', since: '2026-09-17T09:05:00Z' });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    // Different spellings and different minutes inside one hour: one key.
    expect(a.plan.cacheKey).toBe(b.plan.cacheKey);
  });

  it('gives different questions different keys', () => {
    const keys = [
      plan({ place: 'paris', topic: 'floods' }),
      plan({ place: 'tokyo', topic: 'floods' }),
      plan({ place: 'paris', topic: 'fires' }),
      plan({ place: 'paris' }),
      plan({ bbox: [1.8, 48.5, 3.0, 49.2], topic: 'floods' }),
    ].map(o => (o.ok ? o.plan.cacheKey : 'refused'));

    expect(new Set(keys).size).toBe(keys.length);
  });

  it('names the provider in the key, so two vendors never share an answer', () => {
    const other = provider({ id: 'other_news', host: 'other.example' });
    const a = plan({ topic: 'floods' });
    const b = planLookup({ provider: 'other_news', topic: 'floods' }, ctx({ providers: [other] }));
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.plan.cacheKey).not.toBe(b.plan.cacheKey);
  });
});

describe('the refusal vocabulary', () => {
  /* Disjoint from the query door's on purpose, and that disjointness is one of
     the four reasons lookup is a separate door. A value nobody can reach is a
     value that silently does not exist. */
  it('lists every refusal the type allows, with no extras', () => {
    expect(new Set(PROBE_REFUSALS).size).toBe(PROBE_REFUSALS.length);
    expect(PROBE_REFUSALS).toContain('quota_exhausted');
    expect(PROBE_REFUSALS).toContain('no_credential');
    expect(PROBE_REFUSALS).toContain('topic_required');
  });
});

describe('the shared fetch carries the upstream own words', () => {
  /* PIN PROBE-EXPLAIN: this threw `HTTP 502` and discarded the body, which is
     how a GDELT timeout reached a model as "gdelt failed: HTTP 502" — a bare
     status code where the route had written an actual sentence saying what
     went wrong. Every refusal here is by name and in words; dropping the one
     explanation the upstream bothered to send is the opposite of that. */
  it('PIN PROBE-EXPLAIN: reads the reason out of our own refusal envelope', () => {
    expect(explain(JSON.stringify({ ok: false, refusal: 'x', detail: 'GDELT timed out after 12000ms' })))
      .toBe('GDELT timed out after 12000ms');
  });

  it('reads the usual field names a vendor might use', () => {
    expect(explain('{"error":"quota exceeded"}')).toBe('quota exceeded');
    expect(explain('{"message":"bad key"}')).toBe('bad key');
    expect(explain('{"msg":"nope"}')).toBe('nope');
  });

  it('falls back to the raw text when the body is not JSON', () => {
    expect(explain('Bad Gateway')).toBe('Bad Gateway');
  });

  /* A body we cannot read is simply no extra detail, never a second failure on
     top of the first. */
  it('says nothing rather than throwing on an empty or unreadable body', () => {
    expect(explain('')).toBe('');
    expect(explain('   ')).toBe('');
    expect(() => explain('{broken')).not.toThrow();
  });

  /* Enough for a sentence, short enough that an HTML error page does not end up
     in a model's context. */
  it('caps how much of a failing body it carries', () => {
    expect(explain('x'.repeat(5000)).length).toBe(MAX_ERROR_BODY);
  });
});


/* ── WHAT A FAILED CALL COSTS ──
   runLookup reserves a unit of the day's ledger before it dials, because two
   concurrent lookups that both passed the advisory check must not both spend
   the last one. The reservation is released when the dial itself fails: an
   upstream that timed out never served a request, so the vendor did not count
   it. Without the release, an upstream having a bad afternoon emptied the day's
   allowance without ever returning a row — which is how a keyless provider on a
   12-second timeout locked the operator out of the only source they had. */
describe('the ledger against an upstream that will not answer', () => {
  beforeEach(() => {
    resetBudget();
    clearProbeCache();
  });

  const run = (fetchBody: LookupDeps['fetchBody'], at = NOW) => {
    const outcome = planLookup(
      { provider: 'fake_news', bbox: [19.8, 49.9, 20.2, 50.2] },
      ctx({ now: at }),
    );
    if (!outcome.ok) throw new Error(`planning refused: ${outcome.refusal}`);
    return runLookup(outcome.plan, { fetchBody, credential: () => 'k', now: at });
  };

  const boom = (message: string) => () => Promise.reject(new Error(message));

  it('costs nothing when the upstream times out', async () => {
    const out = await run(boom('fake.example timed out after 8000ms'));

    expect(out.ok).toBe(false);
    expect(budgetSpent('fake_news', NOW), 'a timeout consumed a call').toBe(0);
  });

  it('classifies a timeout as provider_timeout, not provider_unavailable', async () => {
    const out = await run(boom('fake.example timed out after 8000ms'));
    expect(out.ok ? '(succeeded)' : out.refusal).toBe('provider_timeout');
  });

  /* The word is the whole signal, and an inner route that rewrites the message
     into a generic sentence takes it away — which is exactly what
     /api/gdelt-events used to do to every GDELT deadline. */
  it('cannot tell a timeout apart once the message is laundered', async () => {
    const out = await run(boom('HTTP 502: Failed to fetch GDELT events'));
    expect(out.ok ? '(succeeded)' : out.refusal).toBe('provider_unavailable');
  });

  it('still charges for a call the vendor actually served', async () => {
    const out = await run(() => Promise.resolve({ rows: [] }));

    expect(out.ok).toBe(true);
    expect(budgetSpent('fake_news', NOW)).toBe(1);
  });

  /* A body we could not read still cost the vendor a call: they served it. Only
     a fetch that never landed is refunded, so the refund cannot become a way of
     retrying a parse failure for free. */
  it('charges for a served call whose body would not parse', async () => {
    const outcome = planLookup(
      { provider: 'fake_news', bbox: [19.8, 49.9, 20.2, 50.2] },
      ctx({ now: NOW, providers: [provider({ parse: () => { throw new Error('unreadable body'); } })] }),
    );
    if (!outcome.ok) throw new Error(`planning refused: ${outcome.refusal}`);

    const out = await runLookup(outcome.plan, {
      fetchBody: () => Promise.resolve({ nonsense: true }),
      credential: () => 'k',
      now: NOW,
    });

    expect(out.ok).toBe(false);
    expect(budgetSpent('fake_news', NOW), 'a served call was refunded').toBe(1);
  });

  it('lets a provider be retried all day while it is down', async () => {
    for (let i = 0; i < 60; i++) {
      clearProbeCache();
      const out = await run(boom('fake.example timed out after 8000ms'));
      expect(out.ok, `attempt ${i + 1} should have reached the upstream`).toBe(false);
      expect(out.ok ? '' : out.refusal).toBe('provider_timeout');
    }
    expect(budgetSpent('fake_news', NOW)).toBe(0);
  });
});

/* ── ONE CONTENT-TYPE, NOT TWO SPELLINGS OF IT ──
   fetchProbeBody applied its JSON default as `{ ...headers, 'Content-Type': … }`.
   Object keys are case-sensitive so a lower-case `content-type` from an adapter
   survived alongside it; header NAMES are case-insensitive, so undici joined
   them and sent `content-type: application/json, application/json`.

   No parser accepts that. Event Registry read the body as empty, found no
   apiKey in it, and answered 401 "User is not logged in" — an authentication
   failure for a request whose key was present and correct, which is an hour
   spent checking a key that was never the problem. Byte-identical bodies sent
   with a single header returned 200 and 25 positioned events. */
describe('the JSON header a POST adapter may already have set', () => {
  const capture = async (headers: Record<string, string>) => {
    let seen: Headers | undefined;
    const original = globalThis.fetch;
    globalThis.fetch = (async (_u: unknown, init: RequestInit) => {
      seen = new Headers(init.headers as HeadersInit);
      return { ok: true, status: 200, json: async () => ({}), text: async () => '' } as unknown as Response;
    }) as typeof fetch;
    try {
      await fetchProbeBody({ url: 'https://x.example/', headers, method: 'POST', body: { a: 1 } }, 1000);
    } finally {
      globalThis.fetch = original;
    }
    return seen!.get('content-type');
  };

  it('does not send the media type twice when the adapter set it lower-case', async () => {
    expect(await capture({ 'content-type': 'application/json' })).toBe('application/json');
  });

  it('nor when the adapter set it in the canonical case', async () => {
    expect(await capture({ 'Content-Type': 'application/json' })).toBe('application/json');
  });

  it('still supplies one when the adapter set none', async () => {
    expect(await capture({ Accept: 'application/json' })).toBe('application/json');
  });

  /* An adapter that deliberately posts something else keeps it, rather than
     having JSON stapled on beside it. */
  it('leaves an adapter’s own media type alone', async () => {
    expect(await capture({ 'content-type': 'application/x-www-form-urlencoded' }))
      .toBe('application/x-www-form-urlencoded');
  });
});

/* ── WHAT THE GLOBE ALREADY HAS, IT DOES NOT BUY AGAIN ──
   Read across two logs from one session. The pane fetched worldnews for Warsaw
   and drew it. The operator hid the layer and asked the brain about Warsaw. The
   brain chose `gdelt` — its tool description told it to — which is a DIFFERENT
   cache key, so nothing was warm, so the globe spent 25 seconds pulling a fresh
   world export to answer a question it had already answered. The brain gave up
   at its own 25s timeout and reported the globe UNREACHABLE while the globe was
   still busy answering it.

   The caller was never in a position to choose: it cannot see which source is
   warm, which has a key here, or which can express the scope. All three live on
   this side, so the choice does too. */
describe('choosing a source when the caller did not name one', () => {
  const NOW2 = Date.parse('2026-09-17T12:00:00Z');

  const free = provider({ id: 'free_one', credentialEnv: null, geoTier: 'native' });
  const paidNative = provider({ id: 'paid_native', credentialEnv: 'PAID_KEY', geoTier: 'native' });
  const paidScoped = provider({
    id: 'paid_scoped', credentialEnv: 'SCOPED_KEY', geoTier: 'scoped', precision: 'scope',
  });

  const pick = (over: Partial<LookupContext> = {}) =>
    chooseProvider({ bbox: [19.8, 49.9, 20.2, 50.2] }, {
      userId: 'adrian', now: NOW2,
      providers: [paidScoped, paidNative, free],
      hasCredential: () => true,
      ...over,
    });

  beforeEach(() => { resetBudget(); clearProbeCache(); });

  /* THE ONE THAT MATTERS. A warm answer is returned by whoever holds it, at no
     cost and no latency, whatever the preference order would otherwise say. */
  it('reuses whichever source already holds this exact answer', async () => {
    // Warm the SCOPED one — the least preferred, so only warmth can explain it.
    const planned = planLookup({ provider: 'paid_scoped', bbox: [19.8, 49.9, 20.2, 50.2] }, {
      userId: 'adrian', now: NOW2, providers: [paidScoped], hasCredential: () => true,
    });
    if (!planned.ok) throw new Error(planned.refusal);
    await runLookup(planned.plan, {
      fetchBody: () => Promise.resolve({}), credential: () => 'k', now: NOW2,
    });

    const chosen = pick();
    expect('provider' in chosen && chosen.provider.id).toBe('paid_scoped');
    expect('warm' in chosen && chosen.warm).toBe(true);
  });

  it('prefers the free source when nothing is warm', () => {
    const chosen = pick();
    expect('provider' in chosen && chosen.provider.id).toBe('free_one');
    expect('warm' in chosen && chosen.warm).toBe(false);
  });

  /* A pin beats a marker: a native source says where a thing happened, a scoped
     one only which area it concerns. */
  it('prefers a positioned source over a scoped one', () => {
    const chosen = chooseProvider({ bbox: [19.8, 49.9, 20.2, 50.2] }, {
      userId: 'adrian', now: NOW2, providers: [paidScoped, paidNative], hasCredential: () => true,
    });
    expect('provider' in chosen && chosen.provider.id).toBe('paid_native');
  });

  it('never picks a source whose key this deployment does not have', () => {
    const chosen = chooseProvider({ bbox: [19.8, 49.9, 20.2, 50.2] }, {
      userId: 'adrian', now: NOW2,
      providers: [paidScoped, paidNative],
      hasCredential: p => p.id === 'paid_scoped',
    });
    expect('provider' in chosen && chosen.provider.id).toBe('paid_scoped');
  });

  /* A country question to a box-only table, say. Refused by name rather than
     answered by whichever source happened to be first. */
  it('refuses by name when no source can express the question', () => {
    const boxOnly = provider({ id: 'box_only', ...caps({ bbox: true, country: false }) });
    const chosen = chooseProvider({ country: 'PL' }, {
      userId: 'adrian', now: NOW2, providers: [boxOnly], hasCredential: () => true,
    });
    expect('refusal' in chosen && chosen.refusal).toBe('capability_unsupported');
  });

  it('refuses by name when every source is keyless of a key', () => {
    const chosen = chooseProvider({ bbox: [19.8, 49.9, 20.2, 50.2] }, {
      userId: 'adrian', now: NOW2, providers: [paidNative], hasCredential: () => false,
    });
    expect('provider' in chosen, 'picked a source it has no key for').toBe(false);
  });

  /* The order must not wander between runs: the same question asked twice must
     reach the same source, or the cache never warms at all. */
  it('is stable, so the same question reaches the same source twice', () => {
    const a = pick();
    const b = pick();
    expect('provider' in a && a.provider.id).toBe('provider' in b && b.provider.id);
  });
});

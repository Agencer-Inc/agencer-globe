/**
 * OSIRIS probe — the adapter contract.
 *
 * One file per upstream, and each one is SPLIT PURE FROM IMPURE:
 *
 *   request(plan, credential) -> { url, headers }    pure
 *   parse(body)               -> RawProbeRow[]       pure
 *   the HTTP call itself                             lives once, in lookup.ts
 *
 * That split is the whole reason this scales. Twenty-five adapters cost
 * twenty-five FIXTURE tests and zero network tests: the two halves where
 * adapter bugs actually live — the query string we build and the shape we read
 * back — are both provable from a checked-in body, without a key, without the
 * network, and without spending a call from a free tier to find out that a
 * parameter name was wrong.
 */

import type { Bbox } from '../earth/places';
import type { GeoPrecision, GeoTier, ProbeScope, RawProbeRow } from './types';

/** What an upstream will accept. A capability it does not declare is refused. */
export interface ProbeCapability {
  /** Accepts a bounding box, or a point-and-radius derived from one. */
  bbox: boolean;
  /** Accepts an ISO 3166-1 alpha-2 country filter. */
  country: boolean;
  /** Accepts free text. */
  query: boolean;
  /**
   * Free text is REQUIRED.
   *
   * The flag that stops a model spending a call on "give me everything". An
   * upstream that would answer such a request with its global firehose is one
   * where a topicless call is almost never what the asker meant, so it is
   * refused by name rather than served expensively.
   */
  needsTopic: boolean;
  /** Accepts a from-date. */
  since: boolean;
  /** The largest page the upstream returns in one call. */
  maxPerCall: number;
  /**
   * Days of history to ask for when the caller named no window.
   *
   * Only for a vendor that REFUSES a question with no conditions at all.
   * Event Registry answers `{"error":"No valid conditions were provided in
   * query part: {}"}` — with HTTP 200 — to a world-news ask, and an empty
   * result that is really a rejected query reads as "no news today". Declaring
   * a window gives every such question one true condition to stand on.
   *
   * Requires `since`. planLookup fills it from its injected clock, so request()
   * stays a pure builder.
   */
  minWindowDays?: number;
}

export interface ProbeProvider {
  /** snake_case, stable. Also the cache-key prefix and the budget ledger key. */
  id: string;
  /**
   * The OSIRIS_LAYERS row this provider belongs to.
   *
   * Licence, source and sourceUrl are read from THAT row and never retyped
   * here, for the same reason registry.ts reads them there: two copies of a
   * licence is one copy that goes stale, and the stale one is the one a
   * consumer is shown. providerRegistryProblems() checks the row exists.
   */
  catalogId: string;
  /**
   * The env var holding the key. THE NAME ONLY. Null when the source is
   * keyless, which is a real and valuable case rather than a missing value —
   * GDELT is free, unauthenticated and unmetered, and a keyless provider is the
   * only kind anybody can test before keys are sorted out.
   *
   * The value is never stored on this object, never logged, and is read from
   * process.env at call time. A provider object that carried its key would put
   * it in every stack trace and every serialised plan.
   */
  credentialEnv: string | null;
  /**
   * When the thing in the env is not the thing the request needs.
   *
   * Every other vendor here issues a key you send verbatim, so `credentialEnv`
   * names it and the door reads it. ACLED issues no key at all: it takes a
   * myACLED email and password and answers with a Bearer token that expires in
   * a day. Pasting one in by hand meant re-pasting it every morning, and
   * `request()` must stay a pure builder — a refresh living inside it would put
   * a network call in the one function the fixture tests rely on being pure.
   *
   * So the exchange lives here, off to the side: async, called at most once per
   * lookup, and free to cache whatever it obtains. `credentialEnv` still names
   * what must be PRESENT for the exchange to be possible, so the no_credential
   * refusal keeps working and still names a variable the operator can go and set.
   */
  credentialExchange?: () => Promise<string>;
  /**
   * The one host this provider may reach.
   *
   * Pinned by a test. These adapters are written by copying each other, and a
   * copied adapter that keeps the previous one's host would send this vendor's
   * key to that vendor — which is a credential leak that looks like a typo.
   */
  host: string;
  capability: ProbeCapability;
  geoTier: GeoTier;
  /** The best precision a row from this provider may claim. */
  precision: GeoPrecision;
  /**
   * The daily ceiling, and the vendor's own words about their plan.
   *
   * `note` is prose and is NEVER parsed, exactly as the catalogue's `cadence`
   * is prose with the machine-readable number beside it. The number is a
   * conservative default someone can change in one line; it is not a
   * measurement, and nothing here claims it is.
   */
  quota: { perDay: number; note: string };
  /** Hard cap on one call. MUST be < ttlMs. */
  timeoutMs: number;
  /** How long an answer from this provider stays warm. */
  ttlMs: number;
  request(plan: ProbePlan, credential: string): ProbeRequest;
  parse(body: unknown): RawProbeRow[];
}

export interface ProbeRequest {
  url: string;
  headers: Record<string, string>;
  /**
   * Defaults to GET, which is what most of these upstreams take.
   *
   * Serper documents a POST with a JSON body and publishes no GET form, so
   * rather than guessing that its query string works, the contract carries the
   * verb. An adapter that needs POST says so and the shared fetch obeys — the
   * alternative was every adapter inventing its own call, which is the thing
   * this split exists to prevent.
   */
  method?: 'GET' | 'POST';
  /** Serialised as JSON when present. Only meaningful with POST. */
  body?: unknown;
}

/**
 * A validated, fully-determined lookup.
 *
 * Produced by planLookup, which is pure, so everything a call depends on —
 * including the cache key — is decided before any I/O happens and can be
 * asserted without any.
 */
export interface ProbePlan {
  provider: ProbeProvider;
  scope: ProbeScope;
  /** The box the scope resolved to, or null for a global scope. */
  bbox: Bbox | null;
  /** The country the scope resolved to, when the provider filters by country. */
  country: string | null;
  topic: string | null;
  /** ISO-8601, already bucketed to the hour. See cacheKey in lookup.ts. */
  since: string | null;
  /** Already clamped to PROBE_MAX_LIMIT. */
  limit: number;
  limitRequested: number;
  cacheKey: string;
}

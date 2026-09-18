/**
 * OSIRIS probe — what a parameterised layer is asked for, and how that question
 * is normalised into one stable key.
 *
 * SEPARATE FROM lookup.ts FOR A REASON THAT IS NOT TIDINESS. page.tsx runs in
 * the browser. lookup.ts reaches the registry, which reaches every adapter,
 * which reaches process.env — importing it from a client component would pull
 * the whole server half of this directory into the browser bundle. This module
 * imports nothing but a type, so both sides can share ONE normalisation rule
 * rather than each writing its own and drifting.
 *
 * That shared rule is what makes the cache work. The pane's fetch-once guard
 * and the door's cache key are computed by the same function, so they agree on
 * when two questions are the same question — and they are pinned together.
 */

import type { Bbox } from '../earth/places';

/**
 * The inputs a parameterised layer carries. Deliberately NOT part of
 * `activeLayers`, which stays a boolean per key: keeping them apart is what
 * stops `set_layers` growing a payload and keeps DEFAULT_ACTIVE_LAYERS the
 * single vocabulary the control door validates against.
 */
export interface LayerParams {
  /**
   * WHICH upstream to ask. Null means the layer's catalogue default.
   *
   * It lives with the scope rather than beside it because it is part of the
   * QUESTION: "news in Krakow according to GDELT" and "according to worldnews"
   * are two different questions with two different answers, two different
   * costs, and two different geo tiers. A key that ignored it would serve one
   * provider's rows under the other's name.
   */
  provider: string | null;
  place: string | null;
  bbox: Bbox | null;
  /** ISO 3166-1 alpha-2, for upstreams that filter by country, not by area. */
  country: string | null;
  topic: string | null;
  since: string | null;
}

export const EMPTY_PARAMS: LayerParams = { provider: null, place: null, bbox: null, country: null, topic: null, since: null };

/** True when a parameterised layer has been given enough to ask anything. */
export function hasScope(params: LayerParams): boolean {
  return params.place !== null || params.bbox !== null || params.country !== null;
}

/**
 * Normalise a topic so two spellings of one question are one key.
 *
 * Lowercased, trimmed, whitespace collapsed, words sorted and de-duplicated:
 * "News Krakow" and "krakow news" are the same question and must not cost two
 * calls. Sorting is what makes word ORDER stop mattering, which is the common
 * case when a model rephrases between turns.
 */
export function topicToken(topic: string): string {
  const words = topic.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...new Set(words)].sort().join(' ');
}

/**
 * A box as a token, rounded to 2 d.p. (~1 km).
 *
 * Unrounded, a box derived from a camera position differs on every pixel of
 * pan: every key unique, no cache hit ever, and a bill that scales with mouse
 * movement.
 */
export function bboxToken(bbox: Bbox): string {
  return bbox.map(n => n.toFixed(2)).join(',');
}

/**
 * An instant floored to the hour, or null if it is not a past instant.
 *
 * A caller that sends `now - 24h` on every turn would otherwise mint a new key
 * every second and never hit the cache once. Probably the single largest saving
 * in the design, and it costs an hour of staleness on a window that was
 * approximate to begin with.
 */
export function sinceBucket(since: string, now: number): string | null {
  const at = new Date(since).getTime();
  if (!Number.isFinite(at)) return null;
  if (at > now) return null; // a window that starts after now is not a window
  return new Date(Math.floor(at / 3_600_000) * 3_600_000).toISOString();
}

/**
 * One stable string for a set of parameters.
 *
 * Used by the pane as the fetch-once key and by the door as the tail of the
 * cache key. Two consumers, one rule, one test.
 */
export function paramsKey(params: LayerParams, now: number = Date.now()): string {
  const scope = params.bbox
    ? `bbox:${bboxToken(params.bbox)}`
    : params.country
      ? `country:${params.country.trim().toUpperCase()}`
      : params.place
        ? `place:${params.place.trim().toLowerCase().replace(/\s+/g, ' ')}`
        : 'global';
  const topic = params.topic ? topicToken(params.topic) : '-';
  const since = params.since ? (sinceBucket(params.since, now) ?? '-') : '-';
  // The provider leads, because it is the first thing that makes two questions
  // different. The server's own cache key opens with it for the same reason.
  const provider = params.provider ?? '-';
  return `${provider}|${scope}|${topic}|${since}`;
}

/** The parameters as a query string, for a route that takes them on a GET. */
export function paramsQuery(params: LayerParams): string {
  const search = new URLSearchParams();
  // Deliberately NOT sent: the route takes ?provider= separately, because it
  // selects the adapter rather than describing the question asked of it.
  if (params.place) search.set('place', params.place);
  if (params.bbox) search.set('bbox', params.bbox.join(','));
  if (params.country) search.set('country', params.country);
  if (params.topic) search.set('topic', params.topic);
  if (params.since) search.set('since', params.since);
  return search.toString();
}

/**
 * Read parameters back off a query string.
 *
 * A bbox that is not four numbers reads as NO bbox rather than as a broken one:
 * the door validates it properly and refuses by name, and this function's job
 * is only to say what was sent, never to decide whether it was good.
 */
export function parseParams(search: URLSearchParams): LayerParams {
  const rawBbox = search.get('bbox');
  let bbox: Bbox | null = null;
  if (rawBbox) {
    const parts = rawBbox.split(',').map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite)) bbox = parts as Bbox;
  }
  return {
    provider: search.get('provider') || null,
    place: search.get('place') || null,
    bbox,
    country: search.get('country') || null,
    topic: search.get('topic') || null,
    since: search.get('since') || null,
  };
}

/**
 * What one source said when it was last switched on.
 *
 * Lives here because the page produces it and the panel renders it, and a
 * second copy of the shape in the component is a second place for it to drift.
 *
 * `rows` is what the source returned; `drawn` is how many of those carried a
 * position. For a `scoped` source the two differ by design — it answers with
 * plenty and places none of it — and showing only one of the numbers is how
 * "the API is broken" and "this API never says where a story is" come to look
 * the same.
 */
export type ProbeSourceStatus =
  | { state: 'loading' }
  | { state: 'ok'; rows: number; drawn: number; ms: number }
  | { state: 'error'; refusal: string; detail: string; status?: number; ms: number };

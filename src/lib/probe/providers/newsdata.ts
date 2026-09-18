/**
 * OSIRIS probe — newsdata.io.
 *
 * A COUNTRY-SCOPED SOURCE. It has no bounding-box filter at all: the only
 * geography it accepts is `country`, and the only geography it RETURNS is
 * `country` (an array, and it is the SOURCE's country) plus `ai_region`, a
 * free-text AI classification that can be a city, a state, a country or a
 * continent. No latitude, no longitude, anywhere in the response.
 *
 * So it is `scoped`, like worldnewsapi, and for a firmer reason: asking it
 * about a city box is not merely imprecise, it is impossible — the call would
 * be unfiltered and the answer would be the world's news anchored on a city.
 * planLookup refuses a box-shaped question to this provider by name and says to
 * send a country instead. The answer then draws as ONE marker at that country,
 * at `scope` precision, with every story keeping its own link.
 *
 * `ai_region` is deliberately NOT used to place rows. It is a string like
 * "Krakow, Malopolskie, Poland" that would need geocoding, and geocoding per
 * row is the step this codebase has not built and will not fake — see geo.ts.
 * It rides along in props so it is visible without being trusted.
 *
 * Docs: https://newsdata.io/openapi.json · https://newsdata.io/documentation
 */

import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'newsdata.io';

interface NewsdataArticle {
  article_id?: unknown;
  title?: unknown;
  link?: unknown;
  description?: unknown;
  pubDate?: unknown;
  source_name?: unknown;
  source_id?: unknown;
  country?: unknown;
  category?: unknown;
  language?: unknown;
  ai_region?: unknown;
  sentiment?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

/** Several of this upstream's fields are arrays of one. Read the first. */
const firstStr = (v: unknown): string | null =>
  Array.isArray(v) ? str(v[0]) : str(v);

export function requestNewsdata(plan: ProbePlan, credential: string): ProbeRequest {
  const url = new URL('/api/1/latest', `https://${HOST}`);

  if (plan.topic) url.searchParams.set('q', plan.topic);
  // Lower case: the vendor's country codes are lower case, unlike the ISO-2
  // the planner normalises to.
  if (plan.country) url.searchParams.set('country', plan.country.toLowerCase());

  /* The free plan caps `size` at 10 — a paid plan allows 50. Asking for more
     than the plan permits is an error rather than a silent trim, so this takes
     the free ceiling. Raise it with the plan, in one place. */
  url.searchParams.set('size', String(Math.min(plan.limit, FREE_PAGE_SIZE)));

  /* NO from-date. `/1/latest` does not accept from_date/to_date — the spec says
     so — and sending one is a 422. Historical windows live on `/1/archive`,
     which is a different endpoint and a different product tier, so `since` is
     not declared as a capability and the planner refuses it. */

  return {
    url: url.toString(),
    // The header form, so the key does not ride the query string into logs.
    headers: { 'X-ACCESS-KEY': credential, Accept: 'application/json' },
  };
}

export const FREE_PAGE_SIZE = 10;

export function parseNewsdata(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of results as NewsdataArticle[]) {
    if (!raw || typeof raw !== 'object') continue;

    // `link`, not `url` — this upstream has no `url` field at all.
    const link = str(raw.link);
    const id = str(raw.article_id) ?? link;
    if (id === null) continue;

    rows.push({
      id: `newsdata-${id}`,
      label: str(raw.title) ?? 'Untitled story',
      kind: (firstStr(raw.category) ?? 'news').toLowerCase().replace(/\s+/g, '_'),
      url: link,
      publisher: str(raw.source_name),
      at: str(raw.pubDate),
      /* No position, and no regionCode either: `country` here is where the
         PUBLISHER is, and using it would file a Reuters piece about Krakow in
         the United Kingdom. The scope's own country anchors the marker. */
      props: {
        description: str(raw.description),
        language: str(raw.language),
        publisherCountry: firstStr(raw.country),
        // Carried so it is visible, NOT used to place anything. See the header.
        aiRegion: firstStr(raw.ai_region),
        sentiment: str(raw.sentiment),
      },
    });
  }
  return rows;
}

export const newsdataProvider: ProbeProvider = {
  id: 'newsdata',
  catalogId: 'news_probe',
  credentialEnv: 'NEWSDATA_API_KEY',
  host: HOST,
  capability: {
    // No box filter exists on this upstream. Declaring it would let the planner
    // accept a city and answer with the world.
    bbox: false,
    country: true,
    query: true,
    needsTopic: false,
    // /1/latest takes `timeframe`, not a from-date; archive is another product.
    since: false,
    maxPerCall: FREE_PAGE_SIZE,
  },
  geoTier: 'scoped',
  precision: 'scope',
  quota: {
    perDay: 10,
    note: 'Free tier: 200 credits/day at 10 articles per credit, 30 credits per 15 minutes, and free articles carry a 12-hour delay. Quoted from the vendor\'s rate-limit page, not measured. 401 on a bad key, 429 on quota or rate limit.',
  },
  timeoutMs: 20_000,
  // Free articles are delayed 12 hours anyway, so a short TTL would re-fetch
  // rows that cannot have changed.
  ttlMs: 30 * 60_000,
  request: requestNewsdata,
  parse: parseNewsdata,
};

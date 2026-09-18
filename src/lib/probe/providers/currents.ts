/**
 * OSIRIS probe — Currents API (currentsapi.services).
 *
 * THE LEAST GEOGRAPHIC SOURCE ON THE LIST, and the clearest case for the
 * `scoped` tier. Its articles carry id, title, description, url, author, image,
 * language, category and published — and NO country, no region, no
 * coordinates. `country` exists only as a request filter; nothing about where a
 * story is comes back.
 *
 * So there is exactly one true statement available: "these stories match the
 * country you asked about". That is a fact about the question. One marker at
 * that country, every story keeping its own link, and no row pretending to a
 * position.
 *
 * It also has no publisher-name field. `author` in the vendor's own sample is a
 * domain rather than a masthead, so it is carried as-is in props and publisher
 * stays null — deriving "BBC" from "bbc.co.uk" would be inventing an
 * attribution, the same call worldnews.ts makes.
 *
 * Docs: https://currentsapi.services/json/swagger.json
 *       https://currentsapi.services/en/docs/search
 */

import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'api.currentsapi.services';

/** The free plan caps a page at 20; the paid ceiling is 300. */
export const FREE_PAGE_SIZE = 20;

interface CurrentsArticle {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  url?: unknown;
  author?: unknown;
  image?: unknown;
  language?: unknown;
  category?: unknown;
  published?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

const firstStr = (v: unknown): string | null =>
  Array.isArray(v) ? str(v[0]) : str(v);

export function requestCurrents(plan: ProbePlan, credential: string): ProbeRequest {
  const url = new URL('/v1/search', `https://${HOST}`);

  // `keywords` for plain text; `query` is the boolean AND/OR/NOT form and is
  // not what a topic from a chat turn looks like.
  if (plan.topic) url.searchParams.set('keywords', plan.topic);
  if (plan.country) url.searchParams.set('country', plan.country);
  url.searchParams.set('page_size', String(Math.min(plan.limit, FREE_PAGE_SIZE)));
  // RFC 3339, which is what the planner's hour-bucketed ISO string already is.
  if (plan.since) url.searchParams.set('start_date', plan.since);

  return {
    url: url.toString(),
    // The spec accepts a bare key as well as a Bearer prefix; the prefix is the
    // documented form and costs nothing to send correctly.
    headers: { Authorization: `Bearer ${credential}`, Accept: 'application/json' },
  };
}

export function parseCurrents(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const news = (body as { news?: unknown }).news;
  if (!Array.isArray(news)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of news as CurrentsArticle[]) {
    if (!raw || typeof raw !== 'object') continue;

    const url = str(raw.url);
    const id = str(raw.id) ?? url;
    if (id === null) continue;

    rows.push({
      id: `currents-${id}`,
      label: str(raw.title) ?? 'Untitled story',
      kind: (firstStr(raw.category) ?? 'news').toLowerCase().replace(/\s+/g, '_'),
      url,
      // No masthead field exists. See the header.
      publisher: null,
      // Format is "2026-09-07 14:22:08 +0000", not ISO-8601. Carried verbatim
      // rather than reformatted: the popup's formatWhen parses it, and a failed
      // parse renders nothing rather than a wrong time.
      at: str(raw.published),
      props: {
        description: str(raw.description),
        language: str(raw.language),
        // A domain in the vendor's own sample, so named for what it is.
        authorField: str(raw.author),
      },
    });
  }
  return rows;
}

export const currentsProvider: ProbeProvider = {
  id: 'currents',
  catalogId: 'news_probe',
  credentialEnv: 'CURRENTS_API_KEY',
  host: HOST,
  capability: {
    bbox: false,
    country: true,
    query: true,
    needsTopic: false,
    since: true,
    maxPerCall: FREE_PAGE_SIZE,
  },
  geoTier: 'scoped',
  precision: 'scope',
  quota: {
    perDay: 10,
    note: 'Free plan caps a page at 20 results and search depth at the last 7 days; the vendor does not document a daily request count, only that quota resets at 00:00 UTC. 401 on a bad key, 429 with Retry-After on quota. This ceiling is our own conservative guard.',
  },
  timeoutMs: 20_000,
  ttlMs: 30 * 60_000,
  request: requestCurrents,
  parse: parseCurrents,
};

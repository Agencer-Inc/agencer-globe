/**
 * OSIRIS probe — Newscatcher v3 (v3-api.newscatcherapi.com).
 *
 * Country-scoped, like newsdata and currents: `countries` is the only
 * geographic filter, the article's `country` is the SOURCE's country, and there
 * are no coordinates anywhere in the response. So it is `scoped` and its answer
 * draws as one marker for the country asked about.
 *
 * TWO THINGS HERE THAT DIFFER FROM EVERY OTHER ADAPTER, and both are the kind
 * of detail that costs a wasted call to discover:
 *
 *   - the auth header is `x-api-token`, NOT `x-api-key` and not `Authorization`
 *   - the date parameters have a TRAILING UNDERSCORE: `from_` and `to_`
 *
 * It also has no `category`; the nearest thing is `theme` from a closed
 * vocabulary (Business, Tech, Politics…). A free-text topic goes to `q`, which
 * is REQUIRED — hence needsTopic, so a topicless call is refused by name rather
 * than rejected by the vendor after spending a credit.
 *
 * NOTE ON COST. Unlike the others there is no free request allowance here: the
 * v3 API is trial-or-paid, with a pay-as-you-go plan where credits are bought.
 * The ceiling below is therefore not "the free tier" but a hard guard on
 * somebody's money.
 *
 * Docs: https://www.newscatcherapi.com/docs/news-api/api-reference/search/search-articles-get
 */

import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'v3-api.newscatcherapi.com';

interface NewscatcherArticle {
  id?: unknown;
  title?: unknown;
  link?: unknown;
  description?: unknown;
  published_date?: unknown;
  name_source?: unknown;
  domain_url?: unknown;
  country?: unknown;
  language?: unknown;
  author?: unknown;
  rank?: unknown;
  is_opinion?: unknown;
  word_count?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

export function requestNewscatcher(plan: ProbePlan, credential: string): ProbeRequest {
  const url = new URL('/api/search', `https://${HOST}`);

  // Required by the upstream. needsTopic makes the planner refuse before we
  // get here, so this fallback should be unreachable — it exists so a future
  // capability change cannot silently send an invalid request.
  url.searchParams.set('q', plan.topic ?? '*');
  if (plan.country) url.searchParams.set('countries', plan.country);
  url.searchParams.set('page_size', String(Math.min(plan.limit, 100)));
  // Trailing underscore. Not a typo.
  if (plan.since) url.searchParams.set('from_', plan.since);

  return {
    url: url.toString(),
    headers: { 'x-api-token': credential, Accept: 'application/json' },
  };
}

export function parseNewscatcher(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const articles = (body as { articles?: unknown }).articles;
  if (!Array.isArray(articles)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of articles as NewscatcherArticle[]) {
    if (!raw || typeof raw !== 'object') continue;

    const link = str(raw.link);
    const id = str(raw.id) ?? link;
    if (id === null) continue;

    rows.push({
      id: `newscatcher-${id}`,
      // `theme` is a request filter rather than a field on the row, so the kind
      // is the one distinction the row itself makes.
      kind: raw.is_opinion === true ? 'opinion' : 'news',
      label: str(raw.title) ?? 'Untitled story',
      url: link,
      // The one country-scoped source that DOES name its publisher.
      publisher: str(raw.name_source),
      at: str(raw.published_date),
      props: {
        description: str(raw.description),
        language: str(raw.language),
        // The SOURCE's country. Named as such, and not used to place anything.
        publisherCountry: str(raw.country),
        domain: str(raw.domain_url),
        author: str(raw.author),
        rank: num(raw.rank),
        wordCount: num(raw.word_count),
      },
    });
  }
  return rows;
}

export const newscatcherProvider: ProbeProvider = {
  id: 'newscatcher',
  catalogId: 'news_probe',
  credentialEnv: 'NEWSCATCHER_API_TOKEN',
  host: HOST,
  capability: {
    bbox: false,
    country: true,
    query: true,
    /* REQUIRED by the upstream: `q` is a mandatory parameter. Refusing here
       costs nothing; letting it through costs a credit to be told the same. */
    needsTopic: true,
    since: true,
    maxPerCall: 100,
  },
  geoTier: 'scoped',
  precision: 'scope',
  quota: {
    perDay: 10,
    note: 'No free request allowance is documented for the v3 News API: it is trial-or-paid, with a pay-as-you-go plan where credits are bought and a 7-day trial on every plan. This ceiling guards spending rather than a free tier. 401 on a bad key, 429 on quota.',
  },
  timeoutMs: 20_000,
  ttlMs: 30 * 60_000,
  request: requestNewscatcher,
  parse: parseNewscatcher,
};

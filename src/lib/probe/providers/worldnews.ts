/**
 * OSIRIS probe — World News API (worldnewsapi.com).
 *
 * A SCOPED SOURCE, AND THE WORKED EXAMPLE OF WHY THAT TIER EXISTS.
 *
 * Its `location-filter` takes "latitude,longitude,radius" and is INPUT ONLY:
 * the response carries no coordinates on any article. The documented article
 * fields are id, title, text, summary, url, image, video, publish_date,
 * authors, category, language, source_country and sentiment — and that is the
 * whole list. So the only true statement available is "these stories concern
 * the area you asked about", which is a fact about the QUERY and not about any
 * one story.
 *
 * Placing each story at the query point would stack a dozen markers on one dot,
 * draw them with the authority of a GPS fix, and show whichever sorted first —
 * exactly the api/news failure. So geoTier is `scoped`, geo.ts turns the whole
 * answer into ONE marker for the area, and every story keeps its own link
 * inside it. See types.ts GeoTier.
 *
 * ALSO ABSENT: a publisher name. There is no `source` or `source_name` field —
 * only `source_country` and the article url. Deriving "bbc.co.uk" into "BBC"
 * would be inventing an attribution, so publisher is null and the popup falls
 * back to the catalogue row's source.
 *
 * Docs: https://worldnewsapi.com/docs/search-news/
 *       https://worldnewsapi.com/docs/authentication/
 *       https://worldnewsapi.com/docs/quotas-and-rate-limiting/
 */

import { bboxCentre } from '../geo';
import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'api.worldnewsapi.com';

/**
 * Radius in kilometres for the location filter.
 *
 * The vendor caps it at 100 and requires at least 1. A scoped answer is
 * anchored at the centre of the asked-for box either way, so this only decides
 * how much the upstream sweeps; 100 is taken because under-reaching returns
 * nothing for a large box and there is no cost difference.
 */
export const RADIUS_KM = 100;

interface WorldNewsArticle {
  id?: unknown;
  title?: unknown;
  url?: unknown;
  publish_date?: unknown;
  source_country?: unknown;
  author?: unknown;
  authors?: unknown;
  summary?: unknown;
  text?: unknown;
  sentiment?: unknown;
  language?: unknown;
  category?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

export function requestWorldNews(plan: ProbePlan, credential: string): ProbeRequest {
  const url = new URL('/search-news', `https://${HOST}`);

  if (plan.topic) url.searchParams.set('text', plan.topic);
  else {
    /* THE VENDOR REFUSES A QUESTION WITH NO FILTER ON IT.
       Measured live: a call carrying only a limit and a sort is answered
       `HTTP 400 — At least one of the following filters must be set: text,
       source-country, language`. A world-news ask has no text and no country by
       definition, so language is the only one of the three it can honestly
       supply, and without it the layer cannot pull at all.

       Note what this narrows it to: English-language coverage, not "the
       world's news". `location-filter` does NOT satisfy the vendor's rule — it
       is not one of the three — so a box alone still needs this. */
    url.searchParams.set('language', 'en');
  }

  // "latitude,longitude,radius in kilometers" — the documented format, and the
  // documented example carries the spaces this omits, which the API accepts.
  if (plan.bbox) {
    const centre = bboxCentre(plan.bbox);
    /* Four decimals, ~11 m, which is far finer than a 100 km radius can use.
       Untrimmed, a box midpoint arrives as 19.950000000000003 — float noise
       that makes the URL ugly, and would make two arithmetically identical
       boxes produce different strings. */
    const at = (n: number) => n.toFixed(4).replace(/\.?0+$/, '');
    url.searchParams.set('location-filter', `${at(centre.lat)},${at(centre.lng)},${RADIUS_KM}`);
  }

  if (plan.since) {
    // The vendor wants "YYYY-MM-DD HH:MM:SS", not ISO-8601 with a T and a Z.
    url.searchParams.set('earliest-publish-date', plan.since.slice(0, 19).replace('T', ' '));
  }

  url.searchParams.set('number', String(Math.min(plan.limit, 100)));
  url.searchParams.set('sort', 'publish-time');
  url.searchParams.set('sort-direction', 'DESC');

  // The key goes in the HEADER, which is what the authentication page
  // recommends: a key on the query string lands in server logs and browser
  // history. The `api-key` query parameter also works and is deliberately not
  // used.
  return { url: url.toString(), headers: { 'x-api-key': credential, Accept: 'application/json' } };
}

export function parseWorldNews(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const news = (body as { news?: unknown }).news;
  if (!Array.isArray(news)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of news as WorldNewsArticle[]) {
    if (!raw || typeof raw !== 'object') continue;

    const id = raw.id === undefined || raw.id === null ? null : String(raw.id);
    const url = str(raw.url);
    if (id === null && url === null) continue;

    rows.push({
      id: `worldnews-${id ?? url}`,
      label: str(raw.title) ?? 'Untitled story',
      kind: (str(raw.category) ?? 'news').toLowerCase().replace(/\s+/g, '_'),
      url,
      // No publisher field exists on this upstream. See the header.
      publisher: null,
      at: str(raw.publish_date),
      /* NO position, placeName or regionCode, and that is the point of this
         adapter. `source_country` is where the PUBLISHER is, not where the
         story is — a Reuters piece about Krakow is stamped GB — so using it
         would move stories to the wrong country with a straight face. */
      props: {
        summary: str(raw.summary),
        language: str(raw.language),
        publisherCountry: str(raw.source_country),
        sentiment: typeof raw.sentiment === 'number' ? raw.sentiment : null,
      },
    });
  }
  return rows;
}

export const worldNewsProvider: ProbeProvider = {
  id: 'worldnews',
  catalogId: 'news_probe',
  credentialEnv: 'WORLDNEWS_API_KEY',
  host: HOST,
  capability: {
    bbox: true,
    // It documents source-country/source-countries, but this adapter scopes by
    // the location filter only: two ways to mean "where" would let a caller set
    // both and get an intersection nobody asked for.
    country: false,
    query: true,
    // A topicless search is legal and returns the firehose. Not required, so a
    // caller asking "what is happening near here" still works.
    needsTopic: false,
    since: true,
    maxPerCall: 100,
  },
  geoTier: 'scoped',
  precision: 'scope',
  quota: {
    /* CONSERVATIVE BY DESIGN, and lower than the arithmetic allows. The free
       plan is 50 points a day; a search costs 1 point plus 0.01 per result, so
       a full page is about 2 points and the plan permits roughly 25 searches.
       Ten is set here on purpose while this is being tested, so an accidental
       loop cannot eat a day's allowance before anyone has seen it work. It is
       a one-line change when that stops being the risk. */
    perDay: 10,
    note: 'Free plan: 50 points/day, 60 requests/minute, 1 concurrent request, one month of history, and a backlink is required. A search costs 1 point plus 0.01 per returned result. Quoted from the vendor\'s pricing and quota pages, not measured.',
  },
  timeoutMs: 20_000,
  // News ages at the hour, not the minute; ten minutes is short enough to feel
  // live and long enough that retyping a question does not spend a second call.
  ttlMs: 10 * 60_000,
  request: requestWorldNews,
  parse: parseWorldNews,
};

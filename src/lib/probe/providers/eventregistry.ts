/**
 * OSIRIS probe — Event Registry (newsapi.ai).
 *
 * THE REASON THIS ONE IS WORTH HAVING. Every other keyed news source here is
 * `scoped`: it lets you filter BY a place and then hands back articles with no
 * position, so the only honest thing to draw is one marker standing for the
 * question. Event Registry clusters articles into EVENTS, and an event carries
 * its own `location.lat` / `location.long` — the publisher's statement of where
 * the thing happened, not a restatement of what was asked. That makes it
 * `native`, and it is the only paid source on this list that earns a real pin.
 *
 * SO IT ASKS /event/getEvents, NOT /article/getArticles. The article endpoint
 * would be another scoped feed and there are four of those already. Events are
 * fewer and slower-moving than articles, which is the right shape for a globe:
 * one dot per thing that happened, with its stories hanging off it.
 *
 * THE SCHEMA IS READ DEFENSIVELY, AND SOME OF IT IS INFERRED. Event Registry
 * documents its request thoroughly and its response loosely; the field names
 * below are taken from the documented examples and are high-confidence, but
 * `location` in particular is a nested object whose exact shape varies with
 * what the vendor knows about a place. Everything is therefore read through
 * guards that yield null rather than throwing, and a row with no usable
 * position becomes an unplaced row — counted, never silently dropped. One real
 * call settles the remaining doubt; until then this comment is the honest
 * statement of what is known, the same way serper.ts records its own.
 *
 * SCOPE IS APPLIED HERE, NOT UPSTREAM — the same shape as gdelt.ts. The vendor
 * has no bounding-box parameter; it narrows by `locationUri`, a Wikipedia-style
 * URI. Nothing in this repo maps an ISO country code to one of those, and the
 * obvious guess — build the article title from the country's English name — is
 * wrong often enough to matter (Myanmar, Czechia, the Congos, every country
 * whose common name is not its article title). A `locationUri` the vendor does
 * not recognise is not a loud failure: it comes back as the WORLD's events,
 * which this app would then draw wearing a country's label. That is exactly the
 * fault the geo tiers exist to prevent, so it is not guessed at.
 *
 * Instead the rows come back positioned and runLookup narrows them to the asked
 * box after placement, which is honest because every row states where it is.
 * `country: false` follows: a country scope has no box to narrow with, so it is
 * refused by name rather than answered globally.
 *
 * THE COST OF THAT CHOICE, SAID PLAINLY: one call returns at most 50 events for
 * the whole world, so a city-sized box will usually hold none of them. That is
 * a true answer, and `outsideScope` reports how many landed elsewhere so the
 * difference between "nothing happened there" and "plenty happened, none near
 * there" survives. Narrowing upstream needs a location URI whose mapping has
 * been verified against the vendor, and that is a separate piece of work.
 *
 * Docs: https://newsapi.ai/documentation
 */

import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'eventregistry.org';

interface ErLocation {
  lat?: unknown;
  long?: unknown;
  label?: unknown;
  country?: unknown;
}

interface ErEvent {
  uri?: unknown;
  title?: unknown;
  summary?: unknown;
  eventDate?: unknown;
  location?: unknown;
  totalArticleCount?: unknown;
  categories?: unknown;
  concepts?: unknown;
  sentiment?: unknown;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/**
 * Event Registry returns multilingual fields as `{ eng: "...", deu: "..." }`
 * and occasionally as a bare string. English is preferred, then whatever single
 * language is present — a title in German is still a title, and dropping it
 * would lose the row over a preference.
 */
export function pickLang(v: unknown): string | null {
  const direct = str(v);
  if (direct !== null) return direct;
  if (v === null || typeof v !== 'object') return null;

  const map = v as Record<string, unknown>;
  const eng = str(map.eng);
  if (eng !== null) return eng;

  for (const value of Object.values(map)) {
    const s = str(value);
    if (s !== null) return s;
  }
  return null;
}

export function requestEventRegistry(plan: ProbePlan, credential: string): ProbeRequest {
  const body: Record<string, unknown> = {
    action: 'getEvents',
    resultType: 'events',
    eventsSortBy: 'date',
    /* Asked for generously rather than at plan.limit, for gdelt.ts's reason:
       one call covers the whole world and runLookup narrows it to the caller's
       box afterwards, so a tight number here would silently empty a small box
       before the filter ever saw it. */
    eventsCount: plan.provider.capability.maxPerCall,
    // Ask for the location explicitly: without it the vendor may answer with
    // events that have no position, which is the entire reason for this adapter.
    eventsIncludeEventLocation: true,
    eventsIncludeEventSummary: true,
    includeLocationGeoLocation: true,
    apiKey: credential,
  };

  if (plan.topic) body.keyword = plan.topic;
  if (plan.since) body.dateStart = plan.since.slice(0, 10);

  return {
    url: `https://${HOST}/api/v1/event/getEvents`,
    // The key rides in the body, not a header: the vendor takes apiKey as a
    // parameter, and putting it in the URL would print it in every access log.
    headers: { 'content-type': 'application/json', Accept: 'application/json' },
    method: 'POST',
    body,
  };
}

export function parseEventRegistry(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];

  // { events: { results: [...] } } — the vendor nests the page inside the
  // action it answered, so a shallow read finds nothing and reports no news.
  const events = (body as { events?: unknown }).events;
  const results = events && typeof events === 'object'
    ? (events as { results?: unknown }).results
    : undefined;
  if (!Array.isArray(results)) return [];

  const rows: RawProbeRow[] = [];
  for (const raw of results as ErEvent[]) {
    if (!raw || typeof raw !== 'object') continue;

    const uri = str(raw.uri);
    if (uri === null) continue;

    const title = pickLang(raw.title);
    const loc = raw.location && typeof raw.location === 'object' ? raw.location as ErLocation : null;
    const lat = loc ? num(loc.lat) : null;
    const lng = loc ? num(loc.long) : null;

    rows.push({
      id: `eventregistry-${uri}`,
      label: title ?? 'Recorded event',
      kind: 'event',
      /* Event Registry publishes a human-readable page per event and this is
         its documented address. Every story inside the cluster keeps its own
         link in the vendor's payload; this is the one that shows them together. */
      url: `https://eventregistry.org/event/${encodeURIComponent(uri)}`,
      // An event is a cluster of publishers, so naming one of them would
      // misattribute the rest. The aggregator is the honest answer here.
      publisher: 'Event Registry',
      at: str(raw.eventDate),
      ...(lat !== null && lng !== null ? { position: { lat, lng } } : {}),
      props: {
        summary: pickLang(raw.summary),
        articleCount: num(raw.totalArticleCount),
        locationLabel: loc ? pickLang(loc.label) : null,
        sentiment: num(raw.sentiment),
      },
    });
  }
  return rows;
}

export const eventRegistryProvider: ProbeProvider = {
  id: 'eventregistry',
  catalogId: 'news_probe',
  credentialEnv: 'EVENTREGISTRY_API_KEY',
  host: HOST,
  capability: {
    /* True because the ROWS can answer a box, not because the vendor can: the
       call is global and runLookup narrows after placement, exactly as gdelt
       does. Legitimate only for a native source — a scoped one doing this would
       be filtering rows whose positions it invented. */
    bbox: true,
    /* False, and deliberately. A country scope carries no box to narrow with,
       and the upstream filter that would do it needs a location URI this repo
       cannot yet produce correctly. Refusing by name beats answering globally
       under a country's label. */
    country: false,
    query: true,
    needsTopic: false,
    since: true,
    maxPerCall: 50,
    /* Measured against the live API: a body carrying no keyword, no location
       and no date is answered HTTP 200 with
       `{"error":"No valid conditions were provided in query part: {}"}` and no
       rows. A world-news ask carries none of those, so it needs a window to be
       a question at all. Seven days is wide enough that a quiet week still
       returns something and narrow enough to stay recent. */
    minWindowDays: 7,
  },
  /** The only keyed source here that states a position per row. */
  geoTier: 'native',
  /* An event's location is the place it is CODED to — a town, a capital, a
     country's centroid — not a surveyed coordinate for the thing itself, and
     the vendor does not grade which it gave. `locality` is the most that can be
     claimed without knowing, and claiming less is the rule this file follows. */
  precision: 'locality',
  quota: {
    perDay: 20,
    note: 'newsapi.ai meters in tokens rather than calls and the free allowance is small; the vendor publishes no per-day call figure. This ceiling is our own conservative guard, not a number read from the vendor.',
  },
  timeoutMs: 20_000,
  // Events are clusters that accrete over hours, not a feed that turns over by
  // the minute: a shorter TTL would re-buy the same cluster.
  ttlMs: 30 * 60_000,
  request: requestEventRegistry,
  parse: parseEventRegistry,
};

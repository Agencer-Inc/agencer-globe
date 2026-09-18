/**
 * OSIRIS probe — Serper Places (serper.dev).
 *
 * The one genuinely LOCATED source on the list that answers about arbitrary
 * subjects: each result carries its own `latitude` and `longitude`, so a row is
 * a real point rather than a country centroid or an area summary.
 *
 * ITS NEWS ENDPOINT IS NOT WIRED, ON PURPOSE. serper's /news items carry title,
 * link, snippet, date, source, imageUrl and position — and no geography at all.
 * `gl` and `location` are input-side only, exactly like worldnewsapi's filter.
 * A news adapter here would be a second scoped provider with nothing the first
 * does not already do, so this one answers about PLACES: what is at a location.
 *
 * A NOTE ON CONFIDENCE. serper's response schema is not on a public docs page —
 * it lives behind the authenticated playground. The field names below are taken
 * from client libraries typed against live responses and are high-confidence
 * but UNOFFICIAL. parse() therefore reads defensively and returns no rows
 * rather than throwing if the shape differs, and one real call with a key
 * settles it. This paragraph is here so the next person knows which half of
 * this file was verified and which was inferred.
 */

import { bboxCentre } from '../geo';
import type { ProbePlan, ProbeProvider, ProbeRequest } from '../provider';
import type { RawProbeRow } from '../types';

const HOST = 'google.serper.dev';

interface SerperPlace {
  title?: unknown;
  address?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  website?: unknown;
  category?: unknown;
  rating?: unknown;
  ratingCount?: unknown;
  phoneNumber?: unknown;
  cid?: unknown;
  position?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v : null;

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * The `ll` string Serper's own Places example shows: "@lat,lng,zoom".
 *
 * A `location` parameter is NOT documented anywhere reachable — this is the
 * geographic control the vendor's published example actually uses, so it is
 * what this adapter sends. Four decimals is ~11 m, far finer than any zoom
 * level here can resolve, and keeps float noise out of the request.
 */
export function llFor(lat: number, lng: number, zoom = 12): string {
  const at = (n: number) => n.toFixed(4).replace(/\.?0+$/, '');
  return `@${at(lat)},${at(lng)},${zoom}z`;
}

export function requestSerper(plan: ProbePlan, credential: string): ProbeRequest {
  /* A POST WITH A JSON BODY, which is the only form the vendor documents.
     Serper publishes no GET variant and no public API reference — the schema
     lives behind its playground — so guessing that a query string works would
     be spending a credit to find out it does not. The shared fetch carries the
     verb for exactly this case. */
  const body: Record<string, unknown> = {
    // `q` is required: a places search with no subject has nothing to look for.
    q: plan.topic ?? 'points of interest',
    num: Math.min(plan.limit, 20),
  };

  if (plan.bbox) {
    const centre = bboxCentre(plan.bbox);
    body.ll = llFor(centre.lat, centre.lng);
  }

  return {
    url: `https://${HOST}/places`,
    method: 'POST',
    body,
    headers: { 'X-API-KEY': credential, Accept: 'application/json' },
  };
}

export function parseSerper(body: unknown): RawProbeRow[] {
  if (!body || typeof body !== 'object') return [];
  const places = (body as { places?: unknown }).places;
  if (!Array.isArray(places)) return [];

  const rows: RawProbeRow[] = [];
  for (const [index, raw] of (places as SerperPlace[]).entries()) {
    if (!raw || typeof raw !== 'object') continue;

    const title = str(raw.title);
    if (title === null) continue;

    const lat = num(raw.latitude);
    const lng = num(raw.longitude);

    rows.push({
      // cid is the stable Google id where present; the index is a fallback so
      // two results in one answer cannot collide.
      id: `serper-${str(raw.cid) ?? `${index}-${title}`}`,
      label: title,
      kind: (str(raw.category) ?? 'place').toLowerCase().replace(/\s+/g, '_'),
      // The place's own website is the click-through. A result without one is
      // not a dead row — it still has an address and a position.
      url: str(raw.website),
      publisher: null,
      // A place has no publication time. Null rather than now(): stamping it
      // with the moment we asked would make every result look brand new.
      at: null,
      ...(lat !== null && lng !== null ? { position: { lat, lng } } : {}),
      props: {
        address: str(raw.address),
        rating: num(raw.rating),
        ratingCount: num(raw.ratingCount),
        phone: str(raw.phoneNumber),
      },
    });
  }
  return rows;
}

export const serperProvider: ProbeProvider = {
  id: 'serper_places',
  catalogId: 'news_probe',
  credentialEnv: 'SERPER_API_KEY',
  host: HOST,
  capability: {
    // Scoped by place NAME, which is what the upstream takes. A bbox is
    // accepted by the planner and narrows the answer after placement.
    bbox: true,
    country: false,
    query: true,
    /* REQUIRED. A places search with no subject is "everything near here",
       which this upstream answers expensively and uselessly. Refused by name
       rather than served. */
    needsTopic: true,
    since: false,
    maxPerCall: 20,
  },
  geoTier: 'native',
  precision: 'point',
  quota: {
    perDay: 10,
    note: 'Serper states 2,500 free queries on sign-up, no card required — a one-off credit allowance rather than a daily free tier. Its quota-exhaustion and bad-key status codes are not documented. This ceiling is our own conservative guard while testing.',
  },
  timeoutMs: 15_000,
  // A restaurant does not move. A week is short enough that a closure shows up
  // eventually and long enough that repeat questions cost nothing.
  ttlMs: 7 * 24 * 60 * 60_000,
  request: requestSerper,
  parse: parseSerper,
};

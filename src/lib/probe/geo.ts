/**
 * OSIRIS probe — placing a row, or saying why it cannot be placed.
 *
 * This is where the honesty lives. api/news is the failure being designed
 * against: a 16-entry keyword table that drops every story mentioning Ukraine
 * onto one dot, so ten stories stack invisibly on one pin and a story about
 * Ukraine policy filed in Washington lands in Kyiv — drawn with exactly the
 * same authority as a surveyed coordinate.
 *
 * Three rules follow from that, and none of them are negotiable:
 *
 *   1. A row is placed by the best evidence it CARRIES, in a fixed order.
 *   2. What that evidence was worth travels with the row, as geoPrecision, and
 *      the paint reads it — so a country-level story cannot look like a street
 *      address even if somebody later forgets this file exists.
 *   3. A row that cannot be placed is COUNTED AND REPORTED, never dropped. A
 *      door that silently returns eight of forty rows makes the world look
 *      empty, and the caller cannot tell that from there being no news.
 */

import { COUNTRY_CENTROIDS } from '../countryCentroids';
import type { Bbox } from '../earth/places';
import type { AggregatedStory, GeoPrecision, ProbeItem, RawProbeRow } from './types';
import type { ProbeProvider } from './provider';

export type Placement =
  | { ok: true; item: ProbeItem }
  | { ok: false; reason: string };

/**
 * ISO 3166-1 alpha-2 -> a representative point.
 *
 * REUSED, not retyped. countryCentroids.ts already holds ~130 of these and its
 * header is explicit about what they are: eyeballed positions for MARKER
 * PLACEMENT, not survey-grade geometry, and not to be used for distance maths.
 * Marker placement is precisely and only what this is — the row is stamped
 * `country` precision, which is the machine-readable form of that same warning.
 *
 * A second hand-typed table here would be a second thing to maintain and a
 * second thing to disagree with the first.
 */
export function countryPoint(code: unknown): { lat: number; lng: number } | null {
  if (typeof code !== 'string') return null;
  // "US-TX" -> "US". An admin-1 code we have no geometry for is worth its
  // country and no more, and saying so is better than refusing the row.
  const alpha2 = code.trim().toUpperCase().split('-')[0];
  if (!/^[A-Z]{2}$/.test(alpha2)) return null;
  if (!Object.hasOwn(COUNTRY_CENTROIDS, alpha2)) return null;
  const [lng, lat] = COUNTRY_CENTROIDS[alpha2];
  return { lat, lng };
}

/** Coordinates that are actually on the globe. */
function realPosition(value: unknown): { lat: number; lng: number } | null {
  if (!value || typeof value !== 'object') return null;
  const { lat, lng } = value as { lat?: unknown; lng?: unknown };
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

/**
 * The precision a placement is worth, never better than the provider claims.
 *
 * A provider that says its best is `region` cannot produce a `point` row even
 * if one of its records happens to carry coordinates — because a vendor that
 * geocodes to a city and reports the city hall's coordinates is reporting
 * precision it does not have, and the declaration in the provider row is the
 * considered judgment about that.
 */
const RANK: Record<GeoPrecision, number> = {
  point: 4, locality: 3, region: 2, country: 1, scope: 0,
};

export function cappedPrecision(found: GeoPrecision, best: GeoPrecision): GeoPrecision {
  return RANK[found] <= RANK[best] ? found : best;
}

/**
 * Place one row.
 *
 * Resolution order, best evidence first:
 *   position   -> point
 *   regionCode -> country
 *   placeName  -> unplaced HERE, deliberately (see below)
 *   nothing    -> unplaced
 *
 * WHY placeName IS NOT GEOCODED IN THIS FUNCTION. Geocoding is a network call
 * per row against Photon/Nominatim, whose usage policy is written for
 * interactive lookups rather than bulk placement, and it is the one step that
 * can silently turn "Springfield" into one of forty Springfields. It belongs at
 * a deliberate, budgeted, cached step that a caller opts into — not inside a
 * pure function that a fan-out calls forty times a second. Until that step
 * exists, a row whose only evidence is a place name is honestly unplaced, and
 * the answer says so and how many.
 */
export function placeRow(row: RawProbeRow, provider: ProbeProvider): Placement {
  const position = realPosition(row.position);
  if (position) {
    // A row that grades its own position is believed about being LESS precise,
    // never about being more: the provider's ceiling still applies.
    const claimed = row.precision ?? 'point';
    return { ok: true, item: item(row, provider, position, cappedPrecision(claimed, provider.precision)) };
  }

  if (row.regionCode !== undefined) {
    const point = countryPoint(row.regionCode);
    if (!point) {
      return { ok: false, reason: `region code ${JSON.stringify(row.regionCode)} is not one this server has a point for` };
    }
    return { ok: true, item: item(row, provider, point, cappedPrecision('country', provider.precision)) };
  }

  if (row.placeName !== undefined) {
    return { ok: false, reason: 'row carries a place name and nothing geocodes it yet' };
  }

  return { ok: false, reason: 'row carries no location at all' };
}

function item(
  row: RawProbeRow,
  provider: ProbeProvider,
  at: { lat: number; lng: number },
  precision: GeoPrecision,
): ProbeItem {
  return {
    id: row.id,
    lat: at.lat,
    lng: at.lng,
    label: row.label,
    kind: row.kind,
    props: {
      ...row.props,
      // Lifted onto props as well as onto the item, because this is what the
      // paint spec and the popup read: both see a feature's properties, not the
      // ProbeItem shape.
      url: row.url,
      publisher: row.publisher,
      at: row.at,
      geoPrecision: precision,
      provider: provider.id,
    },
    geoTier: provider.geoTier,
    geoPrecision: precision,
    url: row.url,
    publisher: row.publisher,
    at: row.at,
  };
}

/**
 * Place every row, keeping the ones that placed and counting the ones that did
 * not, grouped by reason.
 *
 * placed.length + sum(unplaced.count) === rows.length, always. That identity is
 * pinned, and it is what makes "we returned eight of forty" a thing the caller
 * is told rather than a thing it has to notice.
 */
export function placeRows(
  rows: readonly RawProbeRow[],
  provider: ProbeProvider,
  anchor?: Anchor | null,
): {
  placed: ProbeItem[];
  unplaced: { count: number; reason: string }[];
} {
  if (provider.geoTier === 'scoped') return aggregate(rows, provider, anchor ?? null);

  const placed: ProbeItem[] = [];
  const byReason = new Map<string, number>();

  for (const row of rows) {
    const outcome = placeRow(row, provider);
    if (outcome.ok) placed.push(outcome.item);
    else byReason.set(outcome.reason, (byReason.get(outcome.reason) ?? 0) + 1);
  }

  return {
    placed,
    unplaced: [...byReason.entries()].map(([reason, count]) => ({ reason, count })),
  };
}

/** Where a scoped answer hangs, and what to call it. */
export interface Anchor {
  lat: number;
  lng: number;
  /** The place as the caller named it, for the aggregate row's label. */
  label: string;
}

/** The centre of a box, for anchoring a scoped answer. */
export function bboxCentre(bbox: Bbox): { lat: number; lng: number } {
  const [west, south, east, north] = bbox;
  // The antimeridian case: a box that wraps has west > east, so the naive mean
  // lands on the opposite side of the planet. Unwrap by carrying east past
  // +180 before averaging, then fold the result back into -180..180.
  if (west <= east) return { lat: (south + north) / 2, lng: (west + east) / 2 };

  const mid = (west + (east + 360)) / 2;
  return { lat: (south + north) / 2, lng: mid > 180 ? mid - 360 : mid };
}

/**
 * One row for the whole answer, because the provider cannot place any of them.
 *
 * THE HONEST RENDERING OF A SCOPED SOURCE. worldnewsapi will tell you twelve
 * stories concern the area around Krakow; it will not tell you where any one of
 * them happened. So the map gets one marker for the area, sized by the count,
 * and every story keeps its own click-through link inside the popup list.
 *
 * The alternative — twelve features at identical coordinates — draws as a
 * single pin whose popup shows whichever story sorted first, silently hiding
 * eleven. That is the api/news failure with a different data source behind it.
 *
 * With no anchor there is nothing to draw: a global scoped query is a list, not
 * a place, and it is reported unplaced rather than dropped on [0,0].
 */
function aggregate(
  rows: readonly RawProbeRow[],
  provider: ProbeProvider,
  anchor: Anchor | null,
): { placed: ProbeItem[]; unplaced: { count: number; reason: string }[] } {
  if (rows.length === 0) return { placed: [], unplaced: [] };

  if (!anchor) {
    return {
      placed: [],
      unplaced: [{
        count: rows.length,
        reason: `${provider.id} does not publish a location per row, and this query named no place to anchor them to`,
      }],
    };
  }

  const stories: AggregatedStory[] = rows.map(row => ({
    title: row.label,
    url: row.url,
    publisher: row.publisher,
    at: row.at,
  }));

  const newest = rows
    .map(row => row.at)
    .filter((at): at is string => typeof at === 'string')
    .sort()
    .at(-1) ?? null;

  const item: ProbeItem = {
    id: `${provider.id}-${anchor.label}`,
    lat: anchor.lat,
    lng: anchor.lng,
    label: `${rows.length} ${rows.length === 1 ? 'story' : 'stories'} · ${anchor.label}`,
    kind: 'news_area',
    props: {
      count: rows.length,
      area: anchor.label,
      stories,
      geoPrecision: 'scope',
      provider: provider.id,
      at: newest,
      // Stated on the row itself, so anything reading the properties — a popup,
      // a filter, a person in devtools — is told what this marker is and is not.
      note: `${provider.id} filters by area and does not publish a location per story, so these are shown together for the area searched rather than pinned individually.`,
    },
    geoTier: 'scoped',
    geoPrecision: 'scope',
    url: null,
    publisher: null,
    at: newest,
    /* LIFTED TO THE TOP LEVEL, for the same reason url/publisher/at are.
       layer-paint sets a feature's properties to the ITEM, not to item.props,
       so a popup asking for `stories` was reading a key one level above the one
       it lives in and finding nothing. The marker rendered as a title, a
       licence, and no stories at all — "25 stories · tokyo" with an empty body,
       which reads as a broken source rather than a rendering fault.

       The list is the whole point of a scoped answer: the pin is per AREA and
       the link is per STORY, so losing it loses every click-through this
       provider can offer. */
    stories,
  };

  return { placed: [item], unplaced: [] };
}

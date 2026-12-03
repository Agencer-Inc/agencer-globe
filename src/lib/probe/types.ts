/**
 * OSIRIS probe — what an on-demand source is, and what it answers with.
 *
 * THE DISTINCTION THIS WHOLE DIRECTORY EXISTS FOR.
 *
 * Every source the earth server had before this one is AMBIENT: the world is
 * the scope, a timer is the trigger, and /api/earth/query answers from what the
 * scheduler already holds. registry.ts says so three times in its header, and
 * that invariant is what makes planQuery a pure function and makes the query
 * door safe to hand to a model that may call it in a loop.
 *
 * A probe source is not shaped like that. "News in Krakow" makes the place and
 * the subject INPUTS TO THE UPSTREAM CALL — there is no whole-world feed of it
 * to poll, and the vendors meter what they answer. So probes get their own
 * door, their own cache and their own refusals, and the ambient side is left
 * exactly as it is.
 *
 *   query   answers from what we hold.      Free. Never fetches.
 *   lookup  spends a request to find out.   Metered. Always may fetch.
 *
 * A verb that tried to be both would be wrong, and the file that tried to hold
 * both would make the pure planner impure.
 */

import type { Bbox } from '../earth/places';
import type { EarthItem } from '../earth/registry';

/**
 * Where a row's position comes from. DECLARED BY THE PROVIDER, never inferred
 * from whether coordinates happen to be present.
 *
 *   native    the upstream ships lat/lon per row
 *   entity    the upstream names a place in a field; we geocode that string
 *   region    the upstream gives a country or admin code; we join a centroid
 *   scoped    the upstream FILTERS by location but never says where a row is
 *   aspatial  no location at all, and no amount of work will produce one
 *
 * `scoped` is the one that is easy to get wrong, and worldnewsapi is the worked
 * example: its `location-filter` takes "lat,lon,radius" as an INPUT and its
 * response carries no coordinates at all. The only true statement available is
 * "these rows are about the area you asked about" — which is a fact about the
 * QUERY, not about any row. Placing each row at the query point would state
 * something stronger than the data supports and would stack ten stories
 * invisibly on one dot, which is exactly the api/news failure. So a scoped
 * provider yields ONE aggregate row for the area; see geo.ts.
 */
export type GeoTier = 'native' | 'entity' | 'region' | 'scoped' | 'aspatial';

/**
 * How precisely a painted point may be believed.
 *
 * THIS IS THE MOST IMPORTANT FIELD IN THE DIRECTORY. It is what stops a story
 * placed at a country centroid being read as a street address. api/news today
 * is the failure it exists to prevent: a 16-entry keyword table that drops
 * every story mentioning Ukraine onto one dot at [49.487, 31.272] and draws it
 * with exactly the same authority as a GPS fix.
 *
 * It travels onto the painted feature and is read by the paint spec, so the
 * difference is visible on the map and not only in the data.
 */
export type GeoPrecision = 'point' | 'locality' | 'region' | 'country' | 'scope';

/**
 * One story inside an aggregate row.
 *
 * The click-through the user asked for survives here: a scoped provider cannot
 * pin each story, but it can still hand every story its own link, and the
 * popup renders them as a list.
 */
export interface AggregatedStory {
  title: string;
  url: string | null;
  publisher: string | null;
  at: string | null;
}

/**
 * What a lookup is scoped to. Exactly one of these, never two.
 *
 * `country` exists because several upstreams filter ONLY by country and cannot
 * take a box at all. Asking one of those about a city box would fetch the
 * world's news and then anchor it at that city — a global answer wearing a
 * local label, which is worse than refusing. So the scope a caller names has
 * to be one the chosen provider can actually express, and planLookup refuses
 * when it is not.
 */
export type ProbeScope =
  | { kind: 'place'; place: string }
  | { kind: 'bbox'; bbox: Bbox }
  /** ISO 3166-1 alpha-2, upper case. */
  | { kind: 'country'; country: string }
  | { kind: 'global' };

/**
 * A row as the adapter produces it, BEFORE anything has placed it.
 *
 * It states what it KNOWS about location and never invents the rest. At most
 * one of the three location fields is set; a row with none is a row that cannot
 * be placed, which is a legitimate thing for an upstream to return and is
 * counted rather than dropped.
 */
export interface RawProbeRow {
  id: string;
  label: string;
  /** The sub-kind a filter matches on, lowercase. Never free text. */
  kind: string;
  url: string | null;
  publisher: string | null;
  /** ISO-8601, or null when the upstream does not date the row. */
  at: string | null;
  /** The upstream shipped coordinates. */
  position?: { lat: number; lng: number };
  /** The upstream named a place: "Krakow, Poland". To be geocoded. */
  placeName?: string;
  /** The upstream gave a region code: "PL", or "US-TX". */
  regionCode?: string;
  /**
   * How precise THIS row's position is, when the upstream grades its own rows.
   *
   * Almost nothing does. ACLED is the exception and publishes `geo_precision`
   * per event — exact location, nearest town, or only a region — and throwing
   * that away to stamp every located row `point` would discard the one source
   * that tells us when not to trust it. Capped by the provider's own ceiling,
   * never raised above it.
   */
  precision?: GeoPrecision;
  props: Record<string, unknown>;
}

/**
 * A placed row.
 *
 * Deliberately EarthItem plus per-row provenance, because unlike an ambient
 * layer — where every row comes from the one feed the catalogue names — each
 * row here can come from a different publisher, and attributing all of them to
 * the aggregator that relayed them would be a misattribution.
 */
export interface ProbeItem extends EarthItem {
  geoTier: GeoTier;
  geoPrecision: GeoPrecision;
  /** The originating page a human clicks through to. http/https only. */
  url: string | null;
  publisher: string | null;
  at: string | null;
  /**
   * The stories behind an AGGREGATE marker, present only on one.
   *
   * Top level rather than only inside `props` because layer-paint sets a map
   * feature's properties to the ITEM: a popup asking for `stories` reads this
   * level, and while the list lived one level down it found nothing and the
   * marker rendered with an empty body. The pin is per area and the link is per
   * story, so this list is every click-through a scoped provider can offer.
   */
  stories?: { title: string; url: string | null; publisher: string | null; at: string | null }[];
}

/**
 * Refusals, by name.
 *
 * DISJOINT FROM query.ts's Refusal on purpose, and that disjointness is one of
 * the four reasons lookup is a separate door. Widening the query door's union
 * to hold these would break the set-equality pins that exist to stop exactly
 * that kind of drift — and would offer a caller of the free door refusals only
 * the metered one can produce.
 */
export type ProbeRefusal =
  | 'anonymous'
  | 'malformed'
  | 'place_unknown'
  | 'unknown_provider'
  | 'capability_unsupported'
  | 'topic_required'
  | 'no_credential'
  | 'quota_exhausted'
  | 'provider_timeout'
  | 'provider_unavailable';

/** The same list at runtime, so a pin can prove every value is reachable. */
export const PROBE_REFUSALS: readonly ProbeRefusal[] = [
  'anonymous', 'malformed', 'place_unknown', 'unknown_provider',
  'capability_unsupported', 'topic_required', 'no_credential',
  'quota_exhausted', 'provider_timeout', 'provider_unavailable',
];

/** A row the upstream returned that could not be placed, and why. */
export interface Unplaced {
  count: number;
  reason: string;
}

/**
 * What the door read off the catalogue row. Carried VERBATIM, exactly as
 * query.ts does it: licence and source are read, never summarised or defaulted,
 * including when the licence says the terms have not been read.
 */
export interface ProbeProvenance {
  source: string;
  licence: string;
  sourceUrl: string | null;
  /** The vendor's stated quota, in their words. Unverified, and says so. */
  quota: string;
}

export interface ProbeAnswer {
  ok: true;
  provider: string;
  scope: ProbeScope;
  topic: string | null;
  since: string | null;
  items: ProbeItem[];
  /** Placed rows before the limit was applied, so a caller knows what it missed. */
  matched: number;
  returned: number;
  limit: number;
  limitRequested: number;
  limitClamped: boolean;
  /** True when served without calling the upstream. */
  fromCache: boolean;
  cacheAgeSeconds: number | null;
  /**
   * Rows the upstream returned that we could not place, grouped by reason.
   *
   * REPORTED, NEVER SILENTLY DROPPED. A door that quietly returns eight rows
   * when the upstream sent forty is a door that makes the world look empty, and
   * the caller has no way to tell that from there being no news.
   */
  unplaced: Unplaced[];
  /**
   * Rows that placed fine but fell outside the scope asked for.
   *
   * "No events in Krakow" and "1,842 events in this window, none within your
   * box" are different facts. A caller shown only an empty list reports the
   * first when the second is true — and for a source whose window is the whole
   * world, like GDELT, the second is the common case for a city.
   */
  outsideScope: number;
  provenance: ProbeProvenance;
  /** Calls spent today against this provider's declared ceiling. */
  budget: { spentToday: number; perDay: number };
}

export interface ProbeRefused {
  ok: false;
  refusal: ProbeRefusal;
  detail: string;
}

export type ProbeOutcome = ProbeAnswer | ProbeRefused;

export function refuse(refusal: ProbeRefusal, detail: string): ProbeRefused {
  return { ok: false, refusal, detail };
}

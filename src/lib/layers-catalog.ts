/**
 * OSIRIS — the layer catalogue.
 *
 * Two things live here, and the second is checked against the first.
 *
 *   DEFAULT_ACTIVE_LAYERS   the layer vocabulary, and the app's real defaults
 *   OSIRIS_LAYERS           one row per layer, saying what it is and where it
 *                           comes from
 *
 * The vocabulary is not a copy. page.tsx seeds its `activeLayers` state from
 * this const, and the remote-control door validates `set_layers` against
 * `Object.keys(activeLayers)` (page.tsx:414 -> control-door.ts:268). So the
 * list below IS the door's vocabulary at runtime, not a mirror of it, and the
 * both-ways pin in layers-catalog.test.ts compares the rows against the same
 * object the app boots from. Add a layer and forget its row, and the pin names
 * the id it is missing.
 *
 * That property is the whole design. An earlier plan for this file generated
 * the rows by parsing page.tsx by line range; a parser is a second thing that
 * can lie and would need a pin of its own (Law 31). A real import needs none.
 *
 *      page.tsx  useState({ ...DEFAULT_ACTIVE_LAYERS })
 *          |                      |
 *          |  Object.keys         |  LAYER_IDS
 *          v                      v
 *      knownLayerIds          set-equality pin  <---- OSIRIS_LAYERS[].id
 *          |
 *          v
 *      control-door planVerb: refuses any layer not in the list
 *
 * External sources that are NOT on the globe yet (power, World-Monitor) live in
 * source-catalog.ts, which has no vocabulary to check itself against and must
 * not borrow this file's green light.
 *
 * @see source-catalog.ts for the rows this file deliberately does not hold.
 * @see layer-paint.ts for the generic drawing path a row can opt into.
 */

import { isGenericLayer, paintIds, type PaintSpec } from './layer-paint';
import { popupSpecProblems } from './layer-popup';

/**
 * Every layer the app has, with the default it boots with.
 *
 * Written for page.tsx, which is the only consumer that needs the boolean
 * values; everything else here wants the keys (Law 6: name the consumer a
 * default was written for, at the definition site).
 *
 * EVERY DATA LAYER BOOTS OFF, and that is the surface's whole posture rather
 * than a loading optimisation. Eleven used to be on — maritime, cctv and its
 * previews, live news, earthquakes, global incidents, cables and the three sdk
 * meshes — so the page opened as a wall of markers and the first answer
 * performed on it arrived buried under ten things nobody asked for. A clean
 * globe is the honest starting state: the brain turns on what the question
 * needs, and a person turns on whatever they like from the panel.
 *
 * `day_night` is the one exception and it is not an oversight. It is shading,
 * not data — the same reason control-door.ts exempts it from `only` — so it is
 * part of how the earth LOOKS rather than something drawn on top of it.
 *
 * Deliberately NOT `as const`: page.tsx flips these at runtime, and literal
 * `false` types would reject `true`. The inferred type is the same one the
 * inline object produced before it was extracted, so page.tsx typechecks
 * identically.
 */
export const DEFAULT_ACTIVE_LAYERS = {
  flights: false,
  private: false,
  jets: false,
  military: false,
  maritime: false,
  satellites: false,
  sat_comms: false,
  sat_military: false,
  sat_navigation: false,
  sat_earth: false,
  sat_science: false,
  balloons: false,
  cctv: false,
  /* The live preview tiles over the camera dots — see CctvPreviews. */
  cctv_previews: false,
  live_news: false,
  earthquakes: false,
  fires: false,
  weather: false,
  radiation: false,
  infrastructure: false,
  /* Graduated from source-catalog.ts, which is where a source waits until
     something fetches it. Off by default: it is a 12MB once-a-day dataset and
     nothing about the first paint needs it. */
  power_plants: false,
  global_incidents: false,
  war_alerts: false,
  day_night: true,
  cables: false,
  sdk_sea: false,
  sdk_air: false,
  sdk_naval: false,
  terrain_3d: false,
  terrain_elevation: false,
  malware: false,
  cyber_attacks: false,
  gdelt_events: false,
  cf_outages: false,
  cf_attacks: false,
  news_probe: false,
  nasa_events: false,
};

/** Every layer id the door accepts. Drift here fails the build, not a review. */
export type LayerId = keyof typeof DEFAULT_ACTIVE_LAYERS;

export const LAYER_IDS = Object.keys(DEFAULT_ACTIVE_LAYERS) as LayerId[];

/**
 * What a row is actually backed by. There is no `unknown`: a row that cannot
 * say which of these it is has not been researched, and a text field reading
 * "unknown" would pass a not-empty check while proving nothing (Law 31).
 *
 * READ THIS BEFORE TRUSTING A STATUS. Every value here is a judgment recorded
 * from reading the code, NOT the result of probing anything. No feed was
 * called on the leg that wrote these rows. `live` means this app is wired to a
 * named upstream and nothing in the code says it is broken; it does not mean
 * someone watched it answer. A consumer that needs real health has to measure
 * it, and must not read that off this field (Law 3).
 *
 *   live         wired to a named upstream, with no evidence here that it fails
 *   dead         wired up in the app and provably not working: the route is
 *                missing, or nothing reads the id at all
 *   render_only  a drawing toggle with no data behind it by design
 *   unsourced    real data ships, but hardcoded in this repo with no upstream
 *   catalogued   a real upstream exists and is named, and nothing here fetches
 *                it yet; the state every row in source-catalog.ts starts in
 */
export type SourceStatus = 'live' | 'dead' | 'render_only' | 'unsourced' | 'catalogued';

export type { PaintSpec };

export interface CatalogRow {
  /** Stable snake_case. For osiris rows this is the door key, verbatim. */
  id: string;
  kind: 'osiris' | 'power' | 'world_monitor';
  /**
   * ONE plain sentence saying what this layer is, for a human reading a page.
   * Never synonyms, never a phrase list, and never read by code to route on:
   * matching a user's wording against this field would be exactly the
   * regex-on-meaning this catalogue exists to avoid.
   */
  words: string;
  /** Who publishes it, in their own name. When status is not `live`, this says why. */
  source: string;
  /** How often it refreshes, as the app actually polls it or the source states. */
  cadence: string;
  /** The licence in the source's own words. Never a guess. */
  licence: string;
  status: SourceStatus;
  /** Required and must parse as a URL when status is `live`. */
  sourceUrl: string | null;
  /** The control-door key, where one exists. */
  doorKey: string | null;
}

export interface OsirisRow extends CatalogRow {
  kind: 'osiris';
  id: LayerId;
  doorKey: LayerId;
  /** What a person calls this layer, in a few words. No two rows share one. */
  name: string;
  /**
   * The env var a layer route needs before this layer can show its data, by NAME
   * only, and null when it needs none. /api/earth/catalog serves whether one is needed, never this.
   */
  credentialEnv: string | null;
  /** The credit that this source asks for, in the few words that stand in the map's line of sources while the layer is on. */
  credit?: string;
  /**
   * The app route this layer's rows come from, when the generic path fetches
   * it. Absent means page.tsx still fetches it in its own hand-written branch.
   */
  appRoute?: string;
  /**
   * How the layer is drawn, when the generic path draws it. Absent means
   * OsirisMap still hand-writes its paint, and PAINT_EXEMPT below must say why.
   */
  paint?: PaintSpec;
  /**
   * The on-demand provider behind this layer, when it has one.
   *
   * Presence makes the row PARAMETERISED: it is not fetched when the layer is
   * switched on, only when it has been given a place to ask about, and its
   * appRoute is called with those parameters on the query string. An
   * unparameterised generic row is untouched by any of this and still fetches
   * exactly once, as it always did.
   *
   * A parameterised row toggled on with no parameters draws nothing and costs
   * nothing, which is what makes it safe to leave switched on.
   */
  probe?: { provider: string };
}

/**
 * Live layers that the generic paint path does NOT draw, and the reason.
 *
 * The generic path was built alongside the hand-wired one rather than instead
 * of it: a big-bang rewrite of a 2,805-line renderer is how globe work stops
 * shipping. So every live layer is either generic or named here, and
 * genericPaintProblems() below asserts exactly that — which makes "what is
 * still hand-wired" a test output rather than something a person counts by
 * hand, and makes each migration a deletion from this map.
 */
export const PAINT_EXEMPT: Readonly<Record<string, string>> = {
  flights: 'Hand-wired: decimated per zoom and split across four aircraft layers that share one fetch.',
  private: 'Hand-wired: a slice of the shared aircraft fetch, not a source of its own.',
  jets: 'Hand-wired: a slice of the shared aircraft fetch, not a source of its own.',
  military: 'Hand-wired: a slice of the shared aircraft fetch, not a source of its own.',
  maritime: 'Hand-wired: vessel icons are rotated by heading, which the generic circle paint cannot express.',
  satellites: 'Hand-wired: drawn by a custom WebGL layer at true orbital altitude, not as circles.',
  sat_comms: 'Hand-wired: a filtered slice of the satellite WebGL layer.',
  sat_military: 'Hand-wired: a filtered slice of the satellite WebGL layer.',
  sat_navigation: 'Hand-wired: a filtered slice of the satellite WebGL layer.',
  sat_earth: 'Hand-wired: a filtered slice of the satellite WebGL layer.',
  sat_science: 'Hand-wired: a filtered slice of the satellite WebGL layer.',
  cctv: 'Hand-wired: three stacked layers (glow, dot, label) plus the preview tiles that read the same source.',
  earthquakes: 'Hand-wired: radius and colour both interpolate on magnitude, and the label is a built string.',
  fires: 'Hand-wired: drawn as a blurred heat circle rather than a discrete marker.',
  weather: 'Hand-wired: severity drives a match expression across several event types.',
  global_incidents: 'Hand-wired: shares its source with the severity-coloured incident labels.',
  terrain_elevation: 'Hand-wired: a raster DEM source, not a point layer at all.',
  malware: 'Hand-wired: drawn as arcs between two points rather than as points.',
  cyber_attacks: 'Hand-wired: drawn as animated arcs between two points rather than as points.',
  /* CORRECTED, and the correction is not what it first looked like.
     This said "shares the incident source and its severity colouring", which
     describes global_incidents, not this row: gdelt_events has its own route
     (api/gdelt-events), its own map source, and its own click popup
     (OsirisMap.tsx:1149).
     The honest reason is weaker than a limitation. Its paint is a `match` on
     `quad` and a size interpolation on `articles` (OsirisMap.tsx:515-524), and
     the generic path expresses BOTH — PaintColor's field/match/fallback and
     sizeBy respectively. So nothing stops this migrating; it simply has not
     been done. Recorded as an unmigrated row rather than dressed up as
     something the generic path cannot draw. */
  gdelt_events: 'Not yet migrated: its match-on-quad colouring and size-by-articles are both expressible generically, so this exemption is a task outstanding rather than a limitation.',
  cf_outages: 'Hand-wired: country polygons shaded by outage severity, not points.',
  cf_attacks: 'Hand-wired: country polygons shaded by attack volume, not points.',
};

/**
 * Live layers that neither carry a paint spec nor say why they do not.
 *
 * A validator in words, pinned like every other one here (Law 31). A layer that
 * is silently neither is a layer nobody decided about.
 */
/** The rows the generic path fetches and draws. */
export function genericLayers(rows: readonly OsirisRow[] = OSIRIS_LAYERS) {
  return rows.filter(isGenericLayer);
}

/** The rows the generic path draws AND opens a popup for. */
export function popupLayers(rows: readonly OsirisRow[] = OSIRIS_LAYERS) {
  return genericLayers(rows).filter(row => row.paint.popup !== undefined);
}

/**
 * The circle layer ids a click handler should listen on.
 *
 * Derived from the catalogue rather than typed out, so a row that gains a popup
 * gains its click handler with it. OsirisMap registers against this list once
 * and never per row: maplibre takes an array of ids, and a listener added
 * inside the generic paint effect would be re-added on every data refresh.
 */
export function popupLayerIds(rows: readonly OsirisRow[] = OSIRIS_LAYERS): string[] {
  return popupLayers(rows).map(row => paintIds(row.id).circle);
}

export function genericPaintProblems(rows: readonly OsirisRow[] = OSIRIS_LAYERS): string[] {
  const problems: string[] = [];
  for (const row of rows) {
    if (row.status !== 'live') continue;
    const generic = row.paint !== undefined;
    const exempt = Object.hasOwn(PAINT_EXEMPT, row.id);
    if (!generic && !exempt) {
      problems.push(`${row.id} is live with no paint spec and no entry in PAINT_EXEMPT saying why`);
    }
    if (generic && exempt) {
      problems.push(`${row.id} has a paint spec AND an exemption; delete the exemption, it has migrated`);
    }
  }
  for (const id of Object.keys(PAINT_EXEMPT)) {
    if (!rows.some(row => row.id === id)) {
      problems.push(`PAINT_EXEMPT names ${id}, which is not a catalogue row`);
    }
  }
  for (const row of genericLayers(rows)) {
    if (row.paint.popup) problems.push(...popupSpecProblems(row.paint.popup, row.id));
  }
  return problems;
}

/**
 * The rules every row obeys, whichever catalogue it lives in.
 *
 * Returns the problems in words rather than throwing or returning a boolean.
 * A boolean would make a caller collapse "this row is wrong" into "something is
 * wrong somewhere", and the whole reason this catalogue exists is that a
 * not-empty check which cannot say WHAT is empty teaches nobody anything.
 *
 * This function is itself a verifier, so layers-catalog.test.ts pins it against
 * rows built to break each rule. A validator nobody proved rejects anything is
 * a validator that passes everything (Law 31).
 */
export function catalogRowProblems(row: CatalogRow): string[] {
  const problems: string[] = [];
  const text = ['words', 'source', 'cadence', 'licence'] as const;

  for (const field of text) {
    if (typeof row[field] !== 'string' || row[field].trim() === '') {
      problems.push(`${field} is empty`);
      continue;
    }
    // "unknown" is non-empty, so a not-empty check passes on a row nobody
    // researched. Banning the word is what makes the not-empty check mean
    // something: say what is actually true, or set status and explain.
    if (row[field].trim().toLowerCase() === 'unknown') {
      problems.push(`${field} is the word "unknown" — say what is true, or use status`);
    }
  }

  if (typeof row.id !== 'string' || row.id.trim() === '') problems.push('id is empty');

  // words is ONE sentence a person can read. If it ever became a list,
  // something would start matching a user's phrasing against it, and that is
  // the regex-on-meaning this catalogue exists to avoid.
  if (typeof row.words === 'string') {
    if (!/^[^\n]+\.$/.test(row.words)) problems.push('words must be one line ending in a full stop');
    if (/;|\band\/or\b/.test(row.words)) problems.push('words reads as a list, not a sentence');
  }

  // A url is required whenever the row claims a real upstream. `live` is the
  // case the rule was written for; `catalogued` is held to it too, because a
  // catalogued row exists precisely so someone can go and read that source's
  // licence, and a row pointing nowhere cannot be read.
  if (row.status === 'live' || row.status === 'catalogued') {
    if (row.sourceUrl === null) problems.push(`status is ${row.status}, so sourceUrl is required`);
  } else if (row.sourceUrl === null && row.source.trim().length <= 20) {
    // A null url is allowed away from `live`, but only when the row says why.
    problems.push(`status is ${row.status} with no url, so source must say why`);
  }

  // Separate from the required-ness rule above on purpose. Parsing the url
  // only inside the live branch let a `dead` or `unsourced` row carry a
  // malformed url unchallenged, because nothing on that path ever looked at it.
  // If a url is present at all, it has to be one.
  if (row.sourceUrl !== null) {
    try {
      new URL(row.sourceUrl);
    } catch {
      problems.push(`sourceUrl is not a URL: ${row.sourceUrl}`);
    }
  }

  return problems;
}

/**
 * The honest answer for most of this globe, and the reason it is a named
 * constant rather than a repeated string literal: grep it and the count tells
 * you how many layers ship with no licence recorded anywhere in this repo.
 * At the time of writing that is most of them, and none of the code that
 * fetches them says otherwise.
 */
const LICENCE_NOT_READ =
  'Not recorded in this repo. The publisher states its own terms; read them before redistributing.';

/** Four layers are slices of one ADS-B request, so they share a provenance. */
const ADSB = 'adsb.fi open data, falling back to the OpenSky Network (api/flights/route.ts:123, :345).';
const ADSB_URL = 'https://opendata.adsb.fi/api/v2';

/** Six layers are mission-classified slices of one orbital-element fetch. */
const TLE = 'CelesTrak general perturbations element sets, with SatNOGS DB as a fallback (api/satellites/route.ts:78, :115).';
const TLE_URL = 'https://celestrak.org/NORAD/elements/gp.php';
const TLE_CADENCE = 'Fetched once per session and never re-polled; positions are propagated from the element-set epoch.';

/**
 * One row per layer id, in the same order as the vocabulary above.
 *
 * Three of these rows say something the app has never admitted anywhere else:
 * `balloons` and `radiation` are polled every five minutes against routes that
 * do not exist, and `war_alerts` is read by nothing at all. The door accepts
 * all three. Recording that was the point of the status field.
 */
export const OSIRIS_LAYERS: readonly OsirisRow[] = [
  {
    id: 'flights', kind: 'osiris', doorKey: 'flights', status: 'live',
    name: 'Commercial flights', credentialEnv: null,
    words: 'Commercial airliners currently in the air, from crowd-sourced ADS-B receivers.',
    source: ADSB,
    cadence: 'Once when the layer opens, then every 5 minutes (page.tsx:832).',
    licence: LICENCE_NOT_READ, sourceUrl: ADSB_URL,
  },
  {
    id: 'private', kind: 'osiris', doorKey: 'private', status: 'live',
    name: 'Private aircraft', credentialEnv: null,
    words: 'Privately registered aircraft, split out of the same ADS-B feed as commercial traffic.',
    source: ADSB,
    cadence: 'Once when the layer opens, then every 5 minutes (page.tsx:832).',
    licence: LICENCE_NOT_READ, sourceUrl: ADSB_URL,
  },
  {
    id: 'jets', kind: 'osiris', doorKey: 'jets', status: 'live',
    name: 'Private jets', credentialEnv: null,
    words: 'Business jets, split out of the same ADS-B feed by aircraft type.',
    source: ADSB,
    cadence: 'Once when the layer opens, then every 5 minutes (page.tsx:832).',
    licence: LICENCE_NOT_READ, sourceUrl: ADSB_URL,
  },
  {
    id: 'military', kind: 'osiris', doorKey: 'military', status: 'live',
    name: 'Military aircraft', credentialEnv: null,
    words: 'Aircraft carrying military identifiers, split out of the same ADS-B feed.',
    source: ADSB,
    cadence: 'Once when the layer opens, then every 5 minutes (page.tsx:832).',
    licence: LICENCE_NOT_READ, sourceUrl: ADSB_URL,
  },
  {
    id: 'maritime', kind: 'osiris', doorKey: 'maritime', status: 'live',
    name: 'Ships and ports', credentialEnv: 'AIS_API_KEY',
    words: 'The great sea lanes of the world drawn together with the ports and the narrow straits that they join. Ships under way need a key.',
    source: 'aisstream.io for the vessels. The ports and chokepoints are NOT a feed: they are a hand-written constant in this repo (api/maritime/route.ts:9) with no upstream and no licence on any row. The sea lanes are no feed either: public/data/sea-lanes.json, each one worked out round the land from port to port (src/lib/sea-lanes.ts). No line is the track of a ship.',
    cadence: 'Once when the layer opens, then every 10 seconds (page.tsx:842).',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://aisstream.io/',
  },
  {
    id: 'satellites', kind: 'osiris', doorKey: 'satellites', status: 'live',
    name: 'All satellites', credentialEnv: null,
    words: 'Every tracked satellite in orbit, positioned from published orbital elements.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'sat_comms', kind: 'osiris', doorKey: 'sat_comms', status: 'live',
    name: 'Communications satellites', credentialEnv: null,
    words: 'Communications satellites including Starlink, classified by name from the same element set.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'sat_military', kind: 'osiris', doorKey: 'sat_military', status: 'live',
    name: 'Military satellites', credentialEnv: null,
    words: 'Military and intelligence satellites, classified by name from the same element set.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'sat_navigation', kind: 'osiris', doorKey: 'sat_navigation', status: 'live',
    name: 'Navigation satellites', credentialEnv: null,
    words: 'Navigation constellations such as GPS and Galileo, from the same element set.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'sat_earth', kind: 'osiris', doorKey: 'sat_earth', status: 'live',
    name: 'Earth observation satellites', credentialEnv: null,
    words: 'Earth-observation satellites, classified by name from the same element set.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'sat_science', kind: 'osiris', doorKey: 'sat_science', status: 'live',
    name: 'Space stations and telescopes', credentialEnv: null,
    words: 'Crewed stations and science platforms, classified by name from the same element set.',
    source: TLE, cadence: TLE_CADENCE, licence: LICENCE_NOT_READ, sourceUrl: TLE_URL,
  },
  {
    id: 'balloons', kind: 'osiris', doorKey: 'balloons', status: 'dead',
    name: 'High-altitude balloons', credentialEnv: null,
    words: 'High-altitude balloons, wired into the app but never delivered by anything.',
    source: 'None. page.tsx:747 fetches /api/balloons when the layer opens and page.tsx:836 re-fetches it every 5 minutes, and src/app/api/balloons does not exist. The door accepts this layer and the layer panel has no toggle for it.',
    cadence: 'Requested every 5 minutes while the layer is on. Nothing answers.',
    licence: 'None to record. No data has ever reached this layer.',
    sourceUrl: null,
  },
  {
    id: 'cctv', kind: 'osiris', doorKey: 'cctv', status: 'live',
    name: 'CCTV cameras', credentialEnv: null,
    words: 'Public road and city webcams, gathered per country and loaded in batches.',
    source: 'National road-authority camera feeds, collected per country in api/cctv/ (ASFINAG for Austria, Rijkswaterstaat for the Netherlands, plus Bulgaria, Greece and Serbia).',
    cadence: 'Loaded progressively in regional batches, three attempts with backoff (camera-catalog.ts:45).',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://odo.asfinag.at/odo/rest/sec/resource/001/json/webcams',
  },
  {
    id: 'cctv_previews', kind: 'osiris', doorKey: 'cctv_previews', status: 'render_only',
    name: 'Camera previews', credentialEnv: null,
    words: 'Draws a live preview tile over each camera dot instead of a plain marker.',
    source: 'No source of its own. It is a drawing mode over the cctv layer, declared with an empty dataKey at LayerPanel.tsx:97.',
    cadence: 'Redraws with the cctv layer it sits on top of.',
    licence: 'Inherits whatever the cctv layer carries. Nothing new is fetched.',
    sourceUrl: null,
  },
  {
    id: 'live_news', kind: 'osiris', doorKey: 'live_news', status: 'unsourced',
    name: 'Live news channels', credentialEnv: null,
    words: 'Round-the-clock news broadcasts pinned to the city each one comes from.',
    source: 'A hand-written list of YouTube channel URLs in this repo (api/live-news/route.ts:15 onward), each flagged for whether the broadcaster permits embedding. No upstream directory is consulted.',
    cadence: 'Read once when the layer opens. The list only changes when someone edits the file.',
    licence: 'Each broadcaster sets its own terms on YouTube. None of them is recorded here.',
    sourceUrl: null,
  },
  {
    id: 'earthquakes', kind: 'osiris', doorKey: 'earthquakes', status: 'live',
    name: 'Earthquakes', credentialEnv: null,
    words: 'Seismic events of magnitude 2.5 and above from the past 24 hours.',
    source: 'The USGS earthquake feed, no API key required (api/earthquakes/route.ts:11).',
    cadence: 'Every 15 minutes, and only while the tab is visible (page.tsx:684).',
    licence: LICENCE_NOT_READ,
    sourceUrl: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson',
  },
  {
    id: 'fires', kind: 'osiris', doorKey: 'fires', status: 'live',
    name: 'Active fires', credentialEnv: null,
    words: 'Active wildfire detections from orbit, plus currently erupting volcanoes.',
    source: 'NASA FIRMS VIIRS and MODIS 24-hour active fire products, with NASA EONET for volcanoes (api/fires/route.ts:18, :44).',
    cadence: 'Read once when the layer opens. The upstream products cover a rolling 24 hours.',
    licence: LICENCE_NOT_READ,
    sourceUrl: 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv',
  },
  {
    id: 'weather', kind: 'osiris', doorKey: 'weather', status: 'live',
    name: 'Severe weather', credentialEnv: null,
    words: 'Severe weather events worldwide, from storms and floods to droughts.',
    source: 'NASA EONET and the US NWS alert feed, plus GDACS. NOTE: this is the SECOND consumer of the GDACS RSS feed in this app; api/gdelt/route.ts:29 fetches the same URL for global_incidents. This route deliberately drops the earthquake and wildfire types because other layers already carry them (api/weather/route.ts:84).',
    cadence: 'Read once when the layer opens.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://eonet.gsfc.nasa.gov/api/v3/events',
  },
  {
    id: 'radiation', kind: 'osiris', doorKey: 'radiation', status: 'dead',
    name: 'Radiation monitors', credentialEnv: null,
    words: 'Environmental radiation monitoring stations, wired into the app but never delivered.',
    source: 'None. page.tsx:752 fetches /api/radiation when the layer opens and page.tsx:839 re-fetches it every 5 minutes, and src/app/api/radiation does not exist. The door accepts this layer and the layer panel has no toggle for it.',
    cadence: 'Requested every 5 minutes while the layer is on. Nothing answers.',
    licence: 'None to record. No data has ever reached this layer.',
    sourceUrl: null,
  },
  {
    id: 'infrastructure', kind: 'osiris', doorKey: 'infrastructure', status: 'unsourced',
    name: 'Nuclear facilities', credentialEnv: null,
    words: 'Nuclear power stations and research reactors, with their operator and status.',
    source: 'NOT a feed: a hand-written constant in this repo (api/infrastructure/route.ts:35 onward). Individual rows carry a Wikipedia link, and the seven Dutch installations are annotated as ANVS-licensed (:28), but there is no upstream dataset behind any of it.',
    cadence: 'Read once when the layer opens. The list only changes when someone edits the file.',
    licence: 'No dataset licence to record, because there is no dataset. The per-row Wikipedia links carry Wikipedia terms.',
    sourceUrl: null,
  },
  {
    /**
     * THE LICENCE HAS BEEN READ (Dec 30 2026; 313-24 asked for it): the
     * publisher's README gives this data under CC BY 4.0, which asks for a
     * credit. So the row has one, and it stands on the globe while the layer
     * is on. The query door still carries the licence field verbatim onto every
     * answer (query.ts:31-33).
     *
     * WHAT IS ACTUALLY FETCHED. The WRI Global Power Plant Database, which the
     * original row already named as the fallback. GEM publishes its integrated
     * tracker as a spreadsheet release rather than anything a fetcher can pull,
     * so it is not reachable on a cadence at all; source and sourceUrl name the
     * dataset really being read, because those two fields are also carried
     * verbatim onto answers and a row naming GEM while serving WRI would
     * misattribute every plant on the map.
     */
    id: 'power_plants', kind: 'osiris', doorKey: 'power_plants', status: 'live',
    name: 'Power plants', credentialEnv: null, credit: 'Power plants: WRI, CC BY 4.0',
    /**
     * THE FIRST LAYER ON THE GENERIC PAINT PATH. It has no hand-written branch
     * in page.tsx and no hand-written addLayer in OsirisMap: the two fields
     * below are the whole of its wiring, which is the property the generic path
     * exists to buy.
     */
    appRoute: '/api/power-plants',
    paint: {
      dataKey: 'power_plants',
      rowsKey: 'plants',
      // Colour by fuel, which is also the EarthItem `kind` the filter matches
      // on, so what the eye groups and what a query selects are the same thing.
      color: {
        field: 'fuel',
        match: {
          coal: '#D32F2F', gas: '#E65100', oil: '#8D6E63', nuclear: '#F9A825',
          hydro: '#29B6F6', wind: '#00E676', solar: '#FFD700', biomass: '#8BC34A',
          geothermal: '#AB47BC', waste: '#78909C', storage: '#26A69A',
        },
        fallback: '#9E9E9E',
      },
      // Capacity spans five orders of magnitude, so the stops are picked to
      // separate a village diesel set from Belchatow rather than to be linear.
      sizeBy: { field: 'capacityMw', stops: [[0, 2], [100, 4], [1000, 7], [5000, 12]] },
      radius: [[1, 2], [5, 4], [10, 7]],
      label: { field: 'name', minZoom: 7 },
      strokeColor: '#000000',
      opacity: 0.85,
      /**
       * THE FIRST POPUP ON THE GENERIC PATH, and deliberately one without a
       * link: WRI publishes a row per plant, not a page per plant, so there is
       * nothing to click through TO. Declaring `urlField` against a field that
       * does not exist would render an empty anchor and teach the next row's
       * author that a dead link is what a popup looks like.
       */
      popup: {
        titleField: 'name',
        fields: [
          ['Fuel', 'fuel'],
          ['Capacity', 'capacityMw'],
          ['Country', 'country'],
          ['Operator', 'owner'],
          ['Commissioned', 'commissioningYear'],
        ],
      },
    },
    words: 'Electricity generating stations worldwide, with their fuel type and capacity.',
    source: 'The World Resources Institute Global Power Plant Database, read as the published CSV. This is the fallback the 313-22 row already named. The Global Energy Monitor integrated power tracker remains the preferred upstream, but it publishes spreadsheet releases rather than a fetchable feed.',
    cadence: 'The published database is a versioned release, not a feed. This server re-reads it once a day, which is far more often than it changes.',
    licence: 'Creative Commons Attribution 4.0 International (CC BY 4.0), as the README of github.com/wri/global-power-plant-database states it for release 1.3.0, read on Dec 30 2026. No data of GEM is in it, and the terms of GEM have not been read.',
    sourceUrl: 'https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv',
  },
  {
    id: 'global_incidents', kind: 'osiris', doorKey: 'global_incidents', status: 'live',
    name: 'Global incidents', credentialEnv: null,
    words: 'Disaster alerts worldwide, despite the route that serves them being called gdelt.',
    source: 'The GDACS disaster RSS feed (api/gdelt/route.ts:29). NOTE: the route name is misleading and api/gdelt-events/route.ts:11 says so out loud. This is the FIRST of two consumers of the same GDACS URL; the weather layer fetches it again at api/weather/route.ts:159.',
    cadence: 'Read once when the layer opens.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://www.gdacs.org/xml/rss.xml',
  },
  {
    id: 'war_alerts', kind: 'osiris', doorKey: 'war_alerts', status: 'dead',
    name: 'War alerts', credentialEnv: null,
    words: 'Nothing. This layer id exists and no code anywhere reads it.',
    source: 'None. No component, effect or route reads this id: its only appearances in src/ are its own boot default and this catalogue row. Nothing fetches it, nothing draws it, and the layer panel has no toggle for it, yet the control door accepts it and acks a change that cannot happen.',
    cadence: 'Never. There is nothing to refresh.',
    licence: 'None to record. This layer has never carried data.',
    sourceUrl: null,
  },
  {
    id: 'day_night', kind: 'osiris', doorKey: 'day_night', status: 'render_only',
    name: 'Day and night', credentialEnv: null,
    words: 'Shades the half of the globe currently in darkness.',
    source: 'No source. The terminator is computed from the clock, declared with an empty dataKey at LayerPanel.tsx:144.',
    cadence: 'Recomputed as the clock moves. Nothing is fetched.',
    licence: 'Nothing to licence. No third-party data is involved.',
    sourceUrl: null,
  },
  {
    id: 'cables', kind: 'osiris', doorKey: 'cables', status: 'unsourced',
    name: 'Submarine cables', credentialEnv: null,
    words: 'Submarine communications cables drawn as routes across the sea floor.',
    source: 'A GeoJSON file committed to this repo at public/data/submarine-cables.json. It is served as a static asset, not fetched from anywhere, and nothing records where it came from.',
    cadence: 'Read once when the layer opens. The file only changes when someone commits a new one.',
    licence: LICENCE_NOT_READ, sourceUrl: null,
  },
  {
    id: 'sdk_sea', kind: 'osiris', doorKey: 'sdk_sea', status: 'render_only',
    name: 'Sea mesh', credentialEnv: null,
    words: 'Draws the submarine cables once more, and no line between vessels.',
    source: 'No source of its own. The one effect that reads it (OsirisMap.tsx, "Lattice Sensor Mesh") draws the cables of the layer `cables`. No code makes a line between two vessels.',
    cadence: 'Drawn once, when the cables are loaded.',
    licence: 'Inherits what the cables stand under. Nothing new is fetched.',
    sourceUrl: null,
  },
  {
    id: 'sdk_air', kind: 'osiris', doorKey: 'sdk_air', status: 'dead',
    name: 'Air mesh', credentialEnv: null,
    words: 'Lines between planes, named in the app and never made by anything.',
    source: 'None. OsirisMap.tsx shows and hides three line layers for it, and no code ever puts a line in them. The door accepts this layer and the layer panel has no toggle for it.',
    cadence: 'Never. Nothing is made for it.',
    licence: 'None to record. No data has ever reached this layer.',
    sourceUrl: null,
  },
  {
    id: 'sdk_naval', kind: 'osiris', doorKey: 'sdk_naval', status: 'dead',
    name: 'Naval mesh', credentialEnv: null,
    words: 'Lines between navy ships, named in the app and never made by anything.',
    source: 'None. OsirisMap.tsx shows and hides three line layers for it, and no code ever puts a line in them. The door accepts this layer and the layer panel has no toggle for it.',
    cadence: 'Never. Nothing is made for it.',
    licence: 'None to record. No data has ever reached this layer.',
    sourceUrl: null,
  },
  {
    id: 'terrain_3d', kind: 'osiris', doorKey: 'terrain_3d', status: 'render_only',
    name: '3D buildings', credentialEnv: null,
    words: 'Extrudes building footprints into blocks once you are zoomed in past 14.5. On a page without menus the camera goes down to them by itself where the view is one town.',
    source: 'No data layer of its own. It switches on building extrusion in the basemap style, declared with an empty dataKey at LayerPanel.tsx:145.',
    cadence: 'Redrawn as you move the camera. Nothing is polled.',
    licence: 'Carried by whatever basemap style is configured, not by this layer.',
    sourceUrl: null,
  },
  {
    id: 'terrain_elevation', kind: 'osiris', doorKey: 'terrain_elevation', status: 'live',
    name: '3D terrain', credentialEnv: null, credit: 'Terrain: Tilezen Joerd',
    words: 'Tints the land by its height at every zoom, and raises mountains into real relief near the camera.',
    source: 'Terrarium elevation tiles from the AWS elevation-tiles-prod bucket (terrain-tiles.ts:6). The app already surfaces the credits link in the layer panel.',
    cadence: 'Tiles are fetched and cached as you move, only after the camera stops.',
    licence: 'The Tilezen Joerd attribution page states the terms, and map-terrain.ts:55 links it in the UI.',
    sourceUrl: 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md',
  },
  {
    id: 'malware', kind: 'osiris', doorKey: 'malware', status: 'live',
    name: 'Live malware', credentialEnv: null,
    words: 'Hosts newly reported as serving malware, placed where they are hosted.',
    source: 'The abuse.ch URLhaus recent-URLs feed (malware-live.ts:84), pushed to the browser over server-sent events rather than polled.',
    cadence: 'Pushed as URLhaus reports it, so there is no client poll interval at all.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://urlhaus.abuse.ch/downloads/csv_recent/',
  },
  {
    id: 'cyber_attacks', kind: 'osiris', doorKey: 'cyber_attacks', status: 'live',
    name: 'Cyber attacks', credentialEnv: null,
    words: 'Animated arcs from an attributed origin region to a live command-and-control server.',
    source: 'The abuse.ch Feodo Tracker IP blocklist for the destinations (api/cyber-attacks/route.ts:73). The origin end of each arc is NOT measured: it is a family-to-region guess from a lookup table in that route.',
    cadence: 'Once when the layer opens, then every 10 seconds (page.tsx:845).',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://feodotracker.abuse.ch/downloads/ipblocklist.json',
  },
  {
    id: 'gdelt_events', kind: 'osiris', doorKey: 'gdelt_events', status: 'live',
    name: 'GDELT events', credentialEnv: null,
    words: 'Geocoded world news events from the GDELT project, the real one.',
    source: 'The GDELT 2.0 fifteen-minute events export, free and without auth (api/gdelt-events/route.ts:7). This is the layer actually backed by GDELT, unlike global_incidents.',
    cadence: 'Read once when the layer opens, capped at 600 events. GDELT itself publishes every 15 minutes.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://www.gdeltproject.org/',
  },
  {
    /**
     * THE FIRST PARAMETERISED LAYER. It is not fetched when it is switched on;
     * it is fetched when it is given somewhere to ask about, and it is refetched
     * when that changes. Switched on with no place it draws nothing, costs
     * nothing, and says so in the panel.
     *
     * WHY IT CARRIES NO LICENCE OF ITS OWN. Every other row names one upstream
     * and quotes its terms. This one is a window onto whichever provider the
     * asker names, and those have different terms from each other — so stating
     * a single licence here would be stating it wrongly for every provider but
     * one. The answer carries its provider's licence verbatim instead
     * (probe/lookup.ts provenanceFor), and the popup prints that, so the terms
     * still reach the reader; they just arrive per answer rather than per row.
     */
    id: 'news_probe', kind: 'osiris', doorKey: 'news_probe', status: 'live',
    name: 'News for a place', credentialEnv: null,
    appRoute: '/api/probe/layer',
    probe: { provider: 'gdelt' },
    paint: {
      dataKey: 'news_probe',
      rowsKey: 'items',
      // Coloured by how much the position can be believed, so the map itself
      // shows the difference rather than burying it in a property. A point is a
      // place; a country centroid is an argument; an area marker is a summary.
      color: {
        field: 'geoPrecision',
        match: {
          point: '#00E5FF',
          locality: '#4DD0E1',
          region: '#FFB300',
          country: '#FF8A65',
          scope: '#B39DDB',
        },
        fallback: '#9E9E9E',
      },
      radius: [[1, 3], [5, 5], [10, 8]],
      opacity: 0.85,
      strokeColor: '#000000',
      label: { field: 'label', minZoom: 6 },
      popup: {
        titleField: 'label',
        urlField: 'url',
        sourceField: 'publisher',
        // GDELT's export names no publisher, so without this every one of its
        // pins wore this row's `source` sentence as its byline.
        sourceFallbackField: 'provider',
        timeField: 'at',
        // Present only on an aggregate marker from a scoped provider; a normal
        // row has no `stories` property and the list simply does not render.
        listField: 'stories',
        fields: [
          ['Precision', 'geoPrecision'],
          ['Source', 'provider'],
          ['Country', 'country'],
        ],
      },
    },
    words: 'News and world events for a place you name, fetched when you ask rather than polled.',
    source: 'Varies by provider: this layer is a window onto whichever on-demand source the asker names, and each answer carries that source and its licence verbatim.',
    cadence: 'Nothing is polled. One fetch when the layer is given a place, and another when that place or topic changes.',
    licence: 'Varies by provider and is carried on each answer rather than stated here, because this row has more than one upstream and they do not share terms.',
    sourceUrl: 'https://www.gdeltproject.org/',
  },
  {
    id: 'nasa_events', kind: 'osiris', doorKey: 'nasa_events', status: 'live',
    name: 'NASA natural events', credentialEnv: null,
    appRoute: '/api/nasa-events',
    paint: {
      dataKey: 'nasa_events',
      rowsKey: 'events',
      // By category, because that is the only thing that distinguishes one of
      // these pins from another at a glance, and the categories are few and
      // fixed. Anything EONET adds later falls to the neutral colour rather
      // than borrowing a meaning that belongs to something else.
      color: {
        field: 'category',
        match: {
          Wildfires: '#FF6D00',
          Volcanoes: '#D50000',
          'Severe Storms': '#40C4FF',
          'Sea and Lake Ice': '#B3E5FC',
          Floods: '#2979FF',
          Landslides: '#8D6E63',
          'Dust and Haze': '#BCAAA4',
          Drought: '#FFD54F',
          Snow: '#E1F5FE',
          'Temperature Extremes': '#FF8A65',
          Manmade: '#9E9E9E',
          'Water Color': '#26A69A',
          Earthquakes: '#FFAB00',
        },
        fallback: '#9E9E9E',
      },
      radius: [[1, 3], [5, 5], [10, 8]],
      opacity: 0.85,
      strokeColor: '#000000',
      label: { field: 'title', minZoom: 6 },
      popup: {
        titleField: 'title',
        urlField: 'url',
        sourceField: 'source',
        timeField: 'at',
        fields: [
          ['Category', 'category'],
          ['Magnitude', 'magnitude'],
        ],
      },
    },
    words: 'Named natural events from NASA EONET — each with the publisher\'s own coordinate and the incident record behind it.',
    source: 'NASA Earth Observatory Natural Event Tracker v3, keyless (api/nasa-events/route.ts). OVERLAPS TWO EXISTING LAYERS AND THE OVERLAP IS REAL: api/fires already reads EONET for volcanoes and NASA FIRMS for hotspots, and api/earthquakes reads USGS. A FIRMS hotspot is a pixel that was hot on a satellite pass; an EONET wildfire is a named incident with an incident-management record, which is a different row answering a different question.',
    cadence: 'Read once when the layer opens, capped at 500 open events, cached ten minutes. EONET itself updates continuously as its sources report.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://eonet.gsfc.nasa.gov/',
  },
  {
    id: 'cf_outages', kind: 'osiris', doorKey: 'cf_outages', status: 'live',
    name: 'Internet outages', credentialEnv: 'CLOUDFLARE_API_TOKEN',
    words: 'Countries currently seeing an internet disruption, as Cloudflare observes it.',
    source: 'Cloudflare Radar, which needs a CLOUDFLARE_API_TOKEN scoped to Radar Read. Without the token the route reports itself unconfigured and the toggle stays hidden, so the door refuses this layer by name.',
    cadence: 'Read once when the layer opens. One request backs this layer and cf_attacks together.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://radar.cloudflare.com/',
  },
  {
    id: 'cf_attacks', kind: 'osiris', doorKey: 'cf_attacks', status: 'live',
    name: 'Attack origins', credentialEnv: 'CLOUDFLARE_API_TOKEN',
    words: 'Where network attack traffic is originating, as Cloudflare observes it.',
    source: 'Cloudflare Radar, same credential and same request as cf_outages (page.tsx:818). Also hidden and door-refused when the token is absent.',
    cadence: 'Read once when the layer opens. One request backs both Cloudflare layers.',
    licence: LICENCE_NOT_READ, sourceUrl: 'https://radar.cloudflare.com/',
  },
];

/**
 * Built once at module scope: 313-21 and 313-23 look rows up per layer, and a
 * linear scan per layer per frame is the wrong shape for that.
 *
 * Built once means it is a SNAPSHOT, which is why OSIRIS_LAYERS above is
 * readonly. If that array were mutable, a consumer could push a row and get an
 * array and a lookup that disagree: the row would be in OSIRIS_LAYERS and
 * invisible to osirisLayer(). The type is what stops that, not a convention.
 */
const OSIRIS_BY_ID: ReadonlyMap<string, OsirisRow> = new Map(
  OSIRIS_LAYERS.map(row => [row.id, row]),
);

/** The credits that the sources of the layers that are on ask for, in the order of the catalogue. */
export const creditsOn = (active: Readonly<Record<string, boolean>>): string[] =>
  OSIRIS_LAYERS.flatMap((row) => (active[row.id] && row.credit !== undefined ? [row.credit] : []));

export function osirisLayer(id: string): OsirisRow | undefined {
  return OSIRIS_BY_ID.get(id);
}

/**
 * OSIRIS — the remote-control door.
 *
 * A parent web app drives this globe without a reload by posting messages at
 * the window. Twelve verbs: set layers, fly to a coordinate, fit a bounding
 * box, set the projection, set the basemap, show or hide the chrome, open a
 * camera, draw a shape, clear the shapes, set a parameterised layer's inputs,
 * demand a fresh state report, and open a feature's popup. Every accepted verb
 * answers with an ack naming what changed; every rejected one answers with a
 * refusal named in words.
 * A thirteenth, drop_pin, puts a labelled pin at a coordinate, or a tag that he
 * can click: which one he chose is told to the parent. A fourteenth,
 * set_look, puts a look of the app on the globe that is already there.
 *
 * EVERY VERB HERE PERFORMS. None of them answers a question, and an ack says
 * what CHANGED rather than what is there — so "how far is that?" and "what is
 * inside this?" belong to the earth server's doors (api/earth/measure,
 * api/earth/query) and not to another verb here. Control performs,
 * query knows; a verb that did both would make the two inseparable.
 *
 * The door is shut unless BOTH hold:
 *   1. the page URL carries the control flag  (?control=1)
 *   2. the sender's origin is on the allowlist (NEXT_PUBLIC_CONTROL_ORIGINS)
 *
 * Nothing here touches React or the DOM except installControlDoor, and nothing
 * here imports from next/server or node:*. Its only imports are geo.ts, draw.ts,
 * look.ts and earth/places.ts, all four of which are pure and import nothing of
 * their own — so the draw verb validates against draw.ts's OWN minimums,
 * fit_bounds against the earth server's OWN box rules and set_look against the
 * one table of the looks, rather than second copies of any of them, and without
 * dragging a server into the client bundle.
 * The module is isomorphic on purpose:
 * next.config.ts reads the same allowlist to build the CSP frame-ancestors
 * header, so the browser's framing policy and this origin check are always the
 * same list.
 *
 *      parent (allowlisted origin)
 *            |  postMessage {v, id, verb, ...}
 *            v
 *      installControlDoor  --- origin not allowed? --> refuse, DO NOT reply
 *            |                  (never ack a stranger: the page also hosts
 *            |                   third-party camera iframes that post at us)
 *            v
 *      planVerb (pure)  --> refuse(reason, detail)  --> ack back to parent
 *            |
 *            +--> Command --> ControlQueue --> applyCommand (the React side)
 *                                                    |
 *                                                    v
 *                                              ack: what changed
 *
 * @see LayerPanel.tsx for the layer vocabulary this validates against.
 */

import { LINE_REACH, lngLatProblems } from './geo';
import { minPoints, type DrawMode } from './draw';
import { LOOKS, isGround, isLookName, ownRow, type LookName, type OwnRow } from './look';
import { bboxProblems, type Bbox } from './earth/places';

/** URL query flag that arms the door. Absent -> no listener is ever installed. */
export const CONTROL_FLAG = 'control';

/** Bumped when the wire shape changes. The parent sends it; we refuse mismatches. */
export const PROTOCOL = 1;

/**
 * Written for the Mac rig, which serves the parent on localhost. Named here
 * rather than left implicit because a default written for the first consumer
 * becomes a landmine for the second (Law 6).
 */
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

/**
 * A flood cannot starve the map. Verbs beyond this are refused by name rather
 * than silently dropped, so a parent that overruns learns that it did.
 */
export const MAX_QUEUE = 32;

/**
 * Mirrors the `requires` keys in LayerPanel.tsx:135-136. Duplicated rather than
 * imported because that file exports only its memoized component, and this
 * leg's blast radius forbids editing the layer panel to widen its exports.
 * If a third gated layer appears, both places move.
 */
export const LAYER_REQUIREMENTS: Readonly<Record<string, string>> = {
  cf_outages: 'cloudflare',
  cf_attacks: 'cloudflare',
};

/**
 * Layers `only` DOES NOT GOVERN, because they are how the map LOOKS rather
 * than what is ON it.
 *
 * `only` exists so that "show me the power stations in Poland" draws the power
 * stations and nothing competing with them. The day/night terminator competes
 * with nothing — it is shading — and the terrain layers are a rendering mode
 * the operator chose, not an answer to a previous question. Sweeping them off
 * with the data cost exactly that on the rig: every brain command silently
 * turned the night shading off, and no command ever turned it back, so the
 * setting looked broken rather than overridden.
 *
 * WITHOUT MENUS the three are swept like the rest: there no toggle of the panel
 * puts them on, each came by a word of the person like every other layer, and
 * "take everything off" means the mountains too.
 *
 * They remain fully controllable — `on` and `off` name them like any other
 * layer, and the panel's own toggles are untouched. What changed is that a
 * caller narrowing the DATA no longer restyles the map as a side effect.
 *
 * Duplicated here rather than imported from layers-catalog.ts for the reason
 * LAYER_REQUIREMENTS is (:73-77): this module's import list is deliberately
 * three pure files, and the catalogue drags the paint path with it. The
 * catalogue's own test pins that every id here is real.
 */
export const VIEW_LAYERS: readonly string[] = ['day_night', 'terrain_3d', 'terrain_elevation'];

export type Projection = 'globe' | 'mercator';

/**
 * The two basemaps the strip offers: the dark cartographic map the app calls
 * NIGHT MODE, and satellite imagery.
 *
 * A SEPARATE VERB FROM set_projection, though the two sit side by side in the
 * same control strip, because they are different facts about the view:
 * projection is the SHAPE of the world (a globe or a flat sheet) and the
 * basemap is what is PAINTED on it. A caller regularly wants one without the
 * other — satellite imagery on a globe is the common ask — and folding them
 * into one verb would make every change to either restate both.
 */
export type Basemap = 'dark' | 'satellite';

export type ControlVerb =
  | 'set_layers'
  | 'fly_to'
  | 'fit_bounds'
  | 'set_projection'
  | 'set_basemap'
  | 'set_look'
  | 'set_chrome'
  | 'open_camera'
  | 'draw_shape'
  | 'clear_shapes'
  | 'set_layer_params'
  | 'report_state'
  | 'select_feature'
  | 'drop_pin'
  | 'picture';

/**
 * The most vertices one shape may carry.
 *
 * MAX_QUEUE bounds how MANY verbs may wait; nothing bounded how big ONE of them
 * could be. Every drawn shape becomes its own maplibre source plus a fill, a
 * line and a label layer (OsirisMap.tsx:2408 onward), so an unbounded ring is
 * an unbounded render and not merely a long array. A circle drawn by hand is 64
 * vertices (geo.ts:129); this is generous against that by design.
 */
export const MAX_SHAPE_POINTS = 512;

/**
 * The longest place or topic this door will carry.
 *
 * A topic is a few words. Anything approaching this is either a mistake or an
 * attempt to push a payload through a field that is meant to name a subject,
 * and the layer's own door caps it again on the way out.
 */
export const MAX_PARAM_TEXT = 200;

/** The most pins the globe holds at once. Every pin rides the state report, posted
 *  with keepalive and so refused past 64 KiB: at 2,433 bytes for the costliest pin
 *  row, 20 pins stay under 48 KiB and leave the rest of the report its room. */
export const MAX_PINS = 20;

/** What stands on a pin's tag, or in words why it is none: a part that is wrong is refused, never left out in silence. */
function readTag(value: unknown): PlaceTag | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'tag must be an object that holds at least a name';
  const { n, name, price, note, page } = value as Record<string, unknown>;
  const isText = (part: unknown): part is string => typeof part === 'string' && part.length <= MAX_PARAM_TEXT;
  if (!isText(name) || name.trim() === '') return `tag.name must be a non-empty string of at most ${MAX_PARAM_TEXT} characters`;
  for (const [key, part] of Object.entries({ price, note })) {
    if (part !== undefined && part !== null && !isText(part)) return `tag.${key} must be a string of at most ${MAX_PARAM_TEXT} characters`;
  }
  if (n !== undefined && n !== null && !(typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1000)) return 'tag.n must be a whole number from 1 to 999';
  if (page !== undefined && typeof page !== 'boolean') return 'tag.page must be true or false';
  const textOr = (part: unknown) => (typeof part === 'string' && part.trim() !== '' ? part : null);
  return { n: typeof n === 'number' ? n : null, name, price: textOr(price), note: textOr(note), page: page === true };
}

export type RefusalReason =
  | 'origin_not_allowed'
  | 'bad_protocol'
  | 'malformed'
  | 'unknown_verb'
  | 'unknown_layer'
  | 'layer_unavailable'
  | 'invalid_coordinates'
  | 'invalid_bounds'
  | 'invalid_projection'
  | 'invalid_basemap'
  | 'invalid_look'
  | 'menus_off'
  | 'unknown_camera'
  | 'camera_catalogue_not_ready'
  | 'invalid_geometry'
  | 'layer_not_parameterised'
  | 'invalid_params'
  | 'queue_overflow'
  | 'too_many_pins';

export type Ack =
  | {
      v: typeof PROTOCOL;
      ok: true;
      id: string | null;
      verb: ControlVerb;
      /** What actually changed, in the app's own vocabulary. */
      changed: Record<string, unknown>;
    }
  | {
      v: typeof PROTOCOL;
      ok: false;
      id: string | null;
      verb: ControlVerb | null;
      refused: RefusalReason;
      /** Names the offending value, so the caller does not have to guess. */
      detail: string;
    };

/**
 * The most a caller may ask the camera to zoom in when FITTING a box.
 *
 * A box can be arbitrarily small — one power station's extent is metres across
 * — and fitting it exactly would put the camera at street level looking at a
 * single dot with no context around it. The renderer's own route framing caps
 * at 15 for the same reason (OsirisMap.tsx:2650), so this door offers the same
 * ceiling as an option and defaults to it rather than inventing a second rule.
 */
export const FIT_MAX_ZOOM = 15;

/** Pixels of breathing room left around a fitted box. The renderer's route
 *  framing uses 90; a caller may ask for less, never for a negative. */
export const FIT_PADDING = 90;

export type Command =
  | { verb: 'set_layers'; on: string[]; off: string[] }
  /** `only` is EXCLUSIVE of on/off and is resolved to them by the door, so the
   *  React side keeps exactly one way to apply a layer change. See planVerb. */
  | { verb: 'fly_to'; lat: number; lng: number; zoom?: number }
  | { verb: 'fit_bounds'; bbox: Bbox; padding: number; maxZoom: number }
  | { verb: 'set_projection'; projection: Projection; clearTerrain: boolean }
  | { verb: 'set_basemap'; style: Basemap }
  /** `ground` is the colour of the page round the globe; absent, the look's own. */
  | { verb: 'set_look'; look: LookName; ground?: string; colours?: OwnRow; colour?: string }
  | { verb: 'set_chrome'; visible: boolean }
  | { verb: 'open_camera'; cameraId: string }
  /**
   * The SAME shape a human draw produces: a DrawResult in all but name, handed
   * to toShape() by the React side exactly as onDrawComplete's is. A
   * brain-drawn shape and a hand-drawn one are then indistinguishable
   * downstream — to the renderer, the contents sweep, the export and the
   * tripwires alike — because there is only one path.
   */
  | { verb: 'draw_shape'; kind: DrawMode; coords: number[][]; name: string | null }
  | { verb: 'clear_shapes' }
  /**
   * Set what a PARAMETERISED layer is asked about. Carries no data of its own.
   *
   * WHY THIS AND NOT A push_features VERB. A verb that handed the globe rows to
   * draw would let the sender paint coordinates this server never verified,
   * with provenance supplied by the message rather than read from the
   * catalogue — the map would be rendering an assertion as though it were data,
   * and a reader could not tell the two apart. This verb sets a layer's INPUTS,
   * exactly as set_layers sets its on/off, and the globe then fetches through
   * its own door and takes its licence from its own catalogue row. Control
   * performed; query still knows.
   *
   * It also means the pane and the sender see identical rows, because there is
   * one fetch path rather than two that can disagree.
   */
  | {
      verb: 'set_layer_params';
      layer: string;
      params: { place: string | null; bbox: Bbox | null; country: string | null; topic: string | null; since: string | null };
    }
  /**
   * Demands a fresh push. Takes no argument and validates nothing.
   *
   * PERFORMS A REPORT, DOES NOT ANSWER ONE — see the case in planVerb for why
   * this is the one line the whole file holds.
   */
  | { verb: 'report_state' }
  /**
   * Open one feature's popup. This verb OPENS a pin — it performs, exactly
   * like every other row here, and does not answer what the pin says. The
   * contents travel out in the state report like everything else (see
   * report_state), so a reader who wants to know what is inside the popup it
   * opened asks that door, not this one.
   */
  | { verb: 'select_feature'; layer: string; featureId: string }
  /**
   * Put a labelled pin at a coordinate the sender already resolved. An
   * annotation, like a drawn shape: it is listed with the shapes, never with
   * the layers, and a pin sent again under the same id moves rather than stacks.
   * One with a tag stands as a tag that he can click (lib/place-tags.ts).
   */
  | { verb: 'drop_pin'; pinId: string; lat: number; lng: number; label: string | null; tag?: PlaceTag }
  /**
   * One picture of the map as it stands, for the window that holds this page
   * (lib/map-picture.ts). The ack says that it was heard; the picture itself
   * comes behind it by `Answer`, once the map has drawn. Verbs before it are on
   * the map by then, so a look sent first is in it.
   */
  | { verb: 'picture' };

/** One more word to the window that asked, under the ask's own id. What `transfer` names is handed over, not copied. */
export type Answer = (more: Record<string, unknown>, transfer?: Transferable[]) => void;

/**
 * What stands on the tag of a pin: its number in the list that it came from, its
 * name, its price, one more thing that is known of it, and whether the parent has
 * a page to open for it. Which page that is stays with the parent.
 */
export type PlaceTag = { n: number | null; name: string; price: string | null; note: string | null; page: boolean };

/** A pin as the map draws it and the state report lists it. */
export type DroppedPin = { id: string; lat: number; lng: number; label: string | null; tag?: PlaceTag };

/** The live state planVerb needs to decide. Read at call time, never closed over. */
export interface DoorContext {
  /** Every layer id the app actually has. Supplied by the caller so this module
   *  never freezes a catalogue that the app is free to grow (Law 26). */
  knownLayerIds: readonly string[];
  /**
   * The subset of those that accept parameters. Supplied the same way and for
   * the same reason. Absent reads as none, so a deployment that has not wired
   * any parameterised layer refuses set_layer_params by name rather than
   * accepting it and silently doing nothing.
   */
  parameterisedLayerIds?: readonly string[];
  /** Which server-side capabilities this deployment proved it has. */
  capabilities: Readonly<Record<string, boolean>>;
  /** Camera ids currently loaded. `null` means the catalogue has not arrived —
   *  which is NOT the same as a camera being unknown, and must not be reported
   *  as one. The catalogue loads progressively with backoff and only when the
   *  cctv layer is on, so `null` is the normal state early in a session. */
  cameraIds: ReadonlySet<string> | null;
  /** The ids of the pins the globe holds now, so a new pin past MAX_PINS is refused
   *  by name and a drop on a held id moves that pin rather than counting as new. */
  pinIds: ReadonlySet<string>;
  /** The page has no menus (`?menus=none`), so there is nothing for set_chrome to
   *  show. Absent reads as the page with its menus. */
  menusOff?: boolean;
}

export type Decision =
  /** Not for us, or not from anyone we answer. No state change, no reply. */
  | { outcome: 'ignore'; ack: Ack | null }
  | { outcome: 'refuse'; ack: Ack; deliverAck: boolean }
  | { outcome: 'apply'; command: Command; ack: Ack };

/**
 * True when the page URL carries the control flag.
 *
 * PRESENCE, not truthiness. This used to treat `?control=0` and `?control=false`
 * as shut, which half-armed the system: `?control=0` opened the framing
 * exception while leaving the listener uninstalled — the header policy and the
 * door disagreeing about what armed means. One rule, testable the same way in
 * both places, beats a friendlier-looking flag (Law 32).
 *
 * BUT THE TWO HALVES ARE STILL NOT THE SAME TEST, and an earlier version of
 * this comment claimed they were. It said next.config.ts's
 * `has: [{ type: 'query' }]` "can only test that a parameter is PRESENT".
 * Measured against Next 16's matcher, that is FALSE:
 *
 *     if (!hasItem.value && value) { ... return true }
 *     else if (value) { ...regex... }
 *
 * BOTH branches require the value to be TRUTHY, so `?control=` — present, empty
 * — matches NEITHER, falls to the `missing` rule, collects
 * X-Frame-Options: SAMEORIGIN, and the browser refuses the frame before a line
 * of this file runs. That is exactly what happened on the rig: the consumer
 * appended the flag with an empty value, every check on both sides believed
 * itself satisfied, and the pane sat dead.
 *
 * So the rule that actually holds: THIS DOOR arms on presence, and the HEADERS
 * need a truthy value. A caller must send a non-empty one (`?control=1`) to
 * satisfy both. A claim about another file's behaviour is a claim about code,
 * and this one was wrong.
 */
export function isDoorOpen(search: string): boolean {
  return new URLSearchParams(search).has(CONTROL_FLAG);
}

/**
 * Exactly `scheme://host[:port]` and nothing else. The round-trip comparison is
 * what does the work: anything carrying a path, a trailing slash, whitespace or
 * a `;` fails to reproduce itself and is dropped.
 */
function isWellFormedOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return `${url.protocol}//${url.host}` === value;
  } catch {
    return false;
  }
}

/**
 * Splits the configured allowlist; falls back to the localhost default only
 * when nothing was configured at all.
 *
 * Entries are validated because next.config.ts interpolates this list straight
 * into a Content-Security-Policy string. An entry containing `;` would close
 * frame-ancestors and append a directive of its own, so a typo in an env var
 * could quietly rewrite the page's security policy.
 *
 * A configured-but-entirely-invalid list returns EMPTY rather than falling back
 * to localhost. Falling back would be a quiet failure that leaves the door open
 * to an origin the operator never named; empty fails closed and visibly, which
 * is what an operator-armed switch owes you (Law 5).
 */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  const listed = (raw ?? '').split(',').map(entry => entry.trim()).filter(Boolean);
  if (!listed.length) return [...DEFAULT_ALLOWED_ORIGINS];
  return listed.filter(isWellFormedOrigin);
}

export function isOriginAllowed(origin: string, allowed: readonly string[]): boolean {
  // Exact match only. A prefix or suffix test would let app.example.test.evil
  // .test through, which is the whole reason an allowlist exists.
  return allowed.includes(origin);
}

function refusal(
  id: string | null,
  verb: ControlVerb | null,
  refused: RefusalReason,
  detail: string,
): Extract<Ack, { ok: false }> {
  return { v: PROTOCOL, ok: false, id, verb, refused, detail };
}

const VERBS: readonly string[] = [
  'set_layers', 'fly_to', 'fit_bounds', 'set_projection', 'set_basemap',
  'set_look', 'set_chrome', 'open_camera', 'draw_shape', 'clear_shapes', 'set_layer_params',
  'report_state', 'select_feature', 'drop_pin', 'picture',
];

const DRAW_MODES: readonly DrawMode[] = ['polygon', 'rectangle', 'circle', 'line'];

const isDrawMode = (value: unknown): value is DrawMode =>
  typeof value === 'string' && (DRAW_MODES as readonly string[]).includes(value);

/**
 * The rules a geometry from the wire must obey, returned in words.
 *
 * Words rather than a boolean, and pinned against shapes built to break each
 * rule, for the same reason bboxProblems (places.ts:136-143) and
 * registryProblems (registry.ts:243-249) are: a caller told only "invalid"
 * cannot fix anything, and a validator nobody proved rejects anything is a
 * validator that passes everything.
 *
 * The per-mode minimums are draw.ts's OWN (minPoints), read rather than
 * retyped. A polygon needs three points to enclose anything and a line needs
 * two to go anywhere; a door that accepted fewer would hand the map a shape the
 * hand-drawn path could never produce, and the two would stop being one path.
 */
export function shapeProblems(kind: unknown, coords: unknown): string[] {
  if (!isDrawMode(kind)) {
    return [`kind must be one of ${DRAW_MODES.join(', ')}, got ${String(kind)}`];
  }
  if (!Array.isArray(coords)) {
    return ['coords must be an array of [lng, lat] pairs'];
  }

  const least = minPoints(kind);
  if (coords.length < least) {
    return [`a ${kind} needs at least ${least} points, got ${coords.length}`];
  }
  if (coords.length > MAX_SHAPE_POINTS) {
    return [`shape has ${coords.length} points, more than the ${MAX_SHAPE_POINTS} this door draws`];
  }

  const problems: string[] = [];
  for (let i = 0; i < coords.length; i++) {
    // geo.ts owns the per-point rules; the measuring door asks the same
    // question of its path, and one rule with two copies is one rule that
    // drifts. It names the vertex, so a long ring says which one was wrong.
    // A line alone may count on over the date line: it holds no ground, so no
    // question is ever asked with its longitudes (queryRing gives none).
    problems.push(...lngLatProblems(coords[i], `vertex ${i}`, kind === 'line' ? LINE_REACH : undefined));
  }
  return problems;
}

const isVerb = (value: string): value is ControlVerb => VERBS.includes(value);

/** Every entry must be a string naming a layer this build actually has. */
function badLayerId(ids: unknown, known: readonly string[]): string | null {
  if (!Array.isArray(ids)) return null;
  for (const id of ids) {
    if (typeof id !== 'string' || !known.includes(id)) return String(id);
  }
  return null;
}

const asIdList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

/**
 * The verb table. Pure: same inputs, same decision, no side effects.
 * `trusted` says the origin check already passed.
 */
export function planVerb(raw: unknown, trusted: boolean, ctx: DoorContext): Decision {
  // Shape first, and silently. This page hosts third-party camera iframes and
  // an analytics script, all of which post at this window; none of it is ours
  // and none of it deserves a reply.
  if (typeof raw !== 'object' || raw === null) return { outcome: 'ignore', ack: null };
  const message = raw as Record<string, unknown>;
  if (typeof message.verb !== 'string') return { outcome: 'ignore', ack: null };

  const id = typeof message.id === 'string' ? message.id : null;
  const name = message.verb;

  // Before anything else is revealed, including whether the protocol matched.
  if (!trusted) {
    return {
      outcome: 'refuse',
      ack: refusal(id, null, 'origin_not_allowed', 'sender origin is not on the control allowlist'),
      deliverAck: false,
    };
  }

  if (message.v !== PROTOCOL) {
    return {
      outcome: 'refuse',
      ack: refusal(id, null, 'bad_protocol', `this door speaks v${PROTOCOL}, got ${String(message.v)}`),
      deliverAck: true,
    };
  }

  if (!isVerb(name)) {
    return {
      outcome: 'refuse',
      ack: refusal(id, null, 'unknown_verb', `no such verb: ${name}`),
      deliverAck: true,
    };
  }

  switch (name) {
    case 'set_layers': {
      // A non-array `on` used to collapse to [] and be acked ok, so a caller
      // that sent a bare string got "changed nothing" reported as success.
      for (const field of ['on', 'off', 'only'] as const) {
        if (message[field] !== undefined && !Array.isArray(message[field])) {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'malformed', `${field} must be an array of layer ids, got ${typeof message[field]}`),
            deliverAck: true,
          };
        }
      }

      /* ── `only`: the anti-overload scope ──
         "Show me the power stations in Poland" means the power stations and
         NOTHING else, and expressing that with on/off alone would make the
         caller enumerate the other thirty-three ids — which means the caller
         would have to KNOW them, and would be wrong the day a layer is added.
         The vocabulary lives here (ctx.knownLayerIds is the app's live layer
         state), so the scope belongs here too.

         EXCLUSIVE of on/off, and refused rather than merged, for the reason
         query.ts:217 refuses `place` alongside `bbox`: two scopes cannot both
         be the answer, and picking one silently makes the other a no-op the
         caller is never told about.

         `only: []` is legal and means EVERY LAYER OFF — a bare globe. That is
         a real request ("clear it"), and an empty array is the honest spelling
         of it; refusing it would leave no way to ask. */
      const hasOnly = message.only !== undefined;
      if (hasOnly && (message.on !== undefined || message.off !== undefined)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', 'only is exclusive of on/off: two scopes cannot both be the answer'),
          deliverAck: true,
        };
      }

      if (hasOnly) {
        const unknownOnly = badLayerId(message.only, ctx.knownLayerIds);
        if (unknownOnly !== null) {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'unknown_layer', `no such layer: ${unknownOnly}`),
            deliverAck: true,
          };
        }
        const wanted = asIdList(message.only);
        for (const layer of wanted) {
          const needs = LAYER_REQUIREMENTS[layer];
          if (needs && !ctx.capabilities[needs]) {
            return {
              outcome: 'refuse',
              ack: refusal(id, name, 'layer_unavailable', `${layer} needs the ${needs} capability, which this deployment has not configured`),
              deliverAck: true,
            };
          }
        }
        /* Resolved to on/off HERE rather than handed to the React side as a
           third mode. The apply path then keeps exactly one way to change a
           layer, and the ack reports the ids that actually moved rather than
           the shorthand that was typed — which is what "what changed" means. */
        const off = ctx.knownLayerIds.filter(
          (layerId) => !wanted.includes(layerId) && (ctx.menusOff === true || !VIEW_LAYERS.includes(layerId)),
        );
        return {
          outcome: 'apply',
          command: { verb: name, on: wanted, off },
          ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { only: wanted, on: wanted, off } },
        };
      }

      const on = asIdList(message.on);
      const off = asIdList(message.off);
      const unknown = badLayerId(message.on, ctx.knownLayerIds) ?? badLayerId(message.off, ctx.knownLayerIds);
      if (unknown !== null) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'unknown_layer', `no such layer: ${unknown}`),
          deliverAck: true,
        };
      }
      // The layer panel hides layers this deployment has no credentials for
      // (LayerPanel.tsx:246). Writing the boolean straight past that would turn
      // on a layer that can never carry data and that the operator has no
      // visible toggle to turn back off.
      for (const layer of on) {
        const needs = LAYER_REQUIREMENTS[layer];
        if (needs && !ctx.capabilities[needs]) {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'layer_unavailable', `${layer} needs the ${needs} capability, which this deployment has not configured`),
            deliverAck: true,
          };
        }
      }
      return {
        outcome: 'apply',
        command: { verb: name, on, off },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { on, off } },
      };
    }

    case 'fly_to': {
      // Coordinates only. The door does not geocode: resolving a place name is
      // a 20s worst case against an external service (api/geosearch), and the
      // consumer (313-21) already has to know where it is sending the camera.
      const { lat, lng, zoom } = message as { lat?: unknown; lng?: unknown; zoom?: unknown };
      const okLat = typeof lat === 'number' && Number.isFinite(lat) && Math.abs(lat) <= 90;
      const okLng = typeof lng === 'number' && Number.isFinite(lng) && Math.abs(lng) <= 180;
      if (!okLat || !okLng) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_coordinates', 'fly_to takes a finite lat (-90..90) and lng (-180..180); this door does not resolve place names'),
          deliverAck: true,
        };
      }
      const okZoom = typeof zoom === 'number' && Number.isFinite(zoom) && zoom >= 0 && zoom <= 24;
      // Absent zoom is fine and means "keep the current one". A zoom that was
      // sent but is out of range is a caller error, and silently dropping it
      // would ack success for a camera move that did not do what was asked.
      if (zoom !== undefined && !okZoom) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_coordinates', `zoom must be a finite number in 0..24, got ${String(zoom)}`),
          deliverAck: true,
        };
      }
      const command: Command = okZoom ? { verb: name, lat, lng, zoom } : { verb: name, lat, lng };
      return {
        outcome: 'apply',
        command,
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { ...(okZoom ? { lat, lng, zoom } : { lat, lng }) } },
      };
    }

    case 'fit_bounds': {
      /* WHY THIS IS NOT A ZOOM ON fly_to.
         A caller that knows WHERE a thing is rarely knows how far to zoom to
         see it: Poland and one power station inside Poland are the same point
         at two wildly different scales, and fly_to's absent zoom is a fixed
         number either way. A box carries its own scale, so the camera can be
         framed correctly without the caller doing trigonometry it has no
         business doing. The earth server already answers in boxes — a resolved
         place and a query answer both carry one — so this verb takes exactly
         what the query door already hands back. */
      const problems = bboxProblems(message.bbox);
      if (problems.length) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_bounds', problems.join('; ')),
          deliverAck: true,
        };
      }

      /* Both optional, and BOTH refused when sent wrong rather than clamped.
         Clamping would ack `ok` for a frame the caller did not ask for, which
         is the quiet success set_layers had to be fixed for. */
      const { padding, maxZoom } = message as { padding?: unknown; maxZoom?: unknown };
      if (padding !== undefined && (typeof padding !== 'number' || !Number.isFinite(padding) || padding < 0)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_bounds', `padding must be a finite number of pixels, 0 or more, got ${String(padding)}`),
          deliverAck: true,
        };
      }
      if (maxZoom !== undefined && (typeof maxZoom !== 'number' || !Number.isFinite(maxZoom) || maxZoom < 0 || maxZoom > 24)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_bounds', `maxZoom must be a finite number in 0..24, got ${String(maxZoom)}`),
          deliverAck: true,
        };
      }

      const bbox = message.bbox as Bbox;
      const usePadding = padding === undefined ? FIT_PADDING : padding;
      const useMaxZoom = maxZoom === undefined ? FIT_MAX_ZOOM : maxZoom;
      return {
        outcome: 'apply',
        command: { verb: name, bbox, padding: usePadding, maxZoom: useMaxZoom },
        ack: {
          v: PROTOCOL, ok: true, id, verb: name,
          changed: { bbox, padding: usePadding, maxZoom: useMaxZoom },
        },
      };
    }

    case 'set_projection': {
      const projection = message.projection;
      if (projection !== 'globe' && projection !== 'mercator') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_projection', `projection is globe or mercator, got ${String(projection)}`),
          deliverAck: true,
        };
      }
      // Both existing routes to mercator clear terrain first (page.tsx:331-332
      // via selectFlatMap, and the `g` key at page.tsx:437-438). A door that
      // did not would leave the map in a state no other path can produce.
      const clearTerrain = projection === 'mercator';
      return {
        outcome: 'apply',
        command: { verb: name, projection, clearTerrain },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { projection, clearTerrain } },
      };
    }

    case 'set_basemap': {
      /* The strip's own two values, spelled as the app spells them: the state
         behind those buttons is `mapStyle: 'dark' | 'satellite'` and the door
         does not invent a third word for it. 'dark' is what the UI labels
         NIGHT MODE.

         Unlike set_projection this has NO consequence to carry: mercator also
         clears the terrain layers because every other route to it does, while
         changing what is painted on the map implies nothing about what is
         drawn over it. So the verb is exactly its argument. */
      const style = message.style;
      if (style !== 'dark' && style !== 'satellite') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_basemap', `basemap is dark or satellite, got ${String(style)}`),
          deliverAck: true,
        };
      }
      return {
        outcome: 'apply',
        command: { verb: name, style },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { style } },
      };
    }

    case 'set_look': {
      /* The look the app wears, sent each time it changes, with the ground the
         globe stands on. Only colours change on the map that runs: a reload
         would take the layers, the pins and the shapes with it.

         'hologram' is refused like any other word: it is a page of its own,
         opened from the address, and not a look of the app.

         `colours` is a row that the table does not hold: his own colour, made
         into the eight of a row by the app. All eight or none, so that no half
         of the old look is left on the globe. `colour` beside them is the one
         they were made of, where the globe alone wears it. */
      const { look, ground, colour } = message;
      if (!isLookName(look)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_look', `look is one of ${Object.keys(LOOKS).join(', ')}, got ${String(look)}`),
          deliverAck: true,
        };
      }
      if (ground !== undefined && !isGround(ground)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_look', `ground is a colour written #rrggbb, got ${String(ground)}`),
          deliverAck: true,
        };
      }
      const colours = message.colours === undefined ? undefined : ownRow(message.colours);
      if (colours === null) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_look', 'colours are the eight of a row, each written #rrggbb: sea, land, border, coast, rim, dot, ground and ink'),
          deliverAck: true,
        };
      }
      const worn = {
        look,
        ...(ground === undefined ? {} : { ground }),
        ...(colours === undefined ? {} : { colours, ...(isGround(colour) ? { colour } : {}) }),
      };
      return {
        outcome: 'apply',
        command: { verb: name, ...worn },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: worn },
      };
    }

    case 'set_chrome': {
      /* The panels are the page's own furniture, not its data, so this verb
         sits beside set_layers rather than inside it: "hide the clutter" and
         "show only this layer" are different asks and a caller regularly wants
         one without the other.

         A boolean and nothing else — no 'toggle'. A toggle's result depends on
         a state the caller cannot see, so two callers racing would each get an
         ack saying `visible` and disagree about which. An absolute is the only
         spelling whose ack is true for everyone. */
      const visible = message.visible;
      if (typeof visible !== 'boolean') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', `set_chrome takes visible: true or false, got ${typeof visible}`),
          deliverAck: true,
        };
      }
      // Said by name, so the caller does not tell anyone the panels are there.
      if (visible && ctx.menusOff) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'menus_off', 'this page has no menus (menus=none in its address), so there is nothing to show'),
          deliverAck: true,
        };
      }
      return {
        outcome: 'apply',
        command: { verb: name, visible },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { visible } },
      };
    }

    case 'open_camera': {
      const cameraId = message.cameraId;
      if (typeof cameraId !== 'string' || !cameraId) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', 'open_camera needs a cameraId string'),
          deliverAck: true,
        };
      }
      // Not-loaded-yet is not the same fact as no-such-camera, and collapsing
      // the two would report a real camera as unknown for the first stretch of
      // every session.
      if (ctx.cameraIds === null) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'camera_catalogue_not_ready', `the camera catalogue has not loaded yet, so ${cameraId} cannot be resolved; retry, or turn the cctv layer on first`),
          deliverAck: true,
        };
      }
      if (!ctx.cameraIds.has(cameraId)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'unknown_camera', `no such camera: ${cameraId}`),
          deliverAck: true,
        };
      }
      return {
        outcome: 'apply',
        command: { verb: name, cameraId },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { cameraId } },
      };
    }

    case 'draw_shape': {
      const problems = shapeProblems(message.kind, message.coords);
      if (problems.length) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_geometry', problems.join('; ')),
          deliverAck: true,
        };
      }
      // A name that is not a string is refused rather than coerced. String(42)
      // would put "42" on the map and ack it `ok`, which is the same class of
      // quiet success set_layers had to be fixed for (:255-257).
      if (message.name !== undefined && typeof message.name !== 'string') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', `name must be a string, got ${typeof message.name}`),
          deliverAck: true,
        };
      }

      const kind = message.kind as DrawMode;
      const coords = message.coords as number[][];
      const shapeName = typeof message.name === 'string' ? message.name : null;

      return {
        outcome: 'apply',
        command: { verb: name, kind, coords, name: shapeName },
        // What CHANGED, and nothing about what is inside the shape. Answering
        // "what is in here" is the query door's job; an ack that carried
        // contents would make the two doors inseparable.
        ack: {
          v: PROTOCOL, ok: true, id, verb: name,
          changed: { kind, points: coords.length, name: shapeName },
        },
      };
    }

    case 'clear_shapes': {
      // Takes no argument. Clearing ONE shape would need the door to know the
      // ids the React side generates, which is a DoorContext it does not have
      // and a fact this verb would then be able to report — so it is a separate
      // row, not a quiet option on this one.
      return {
        outcome: 'apply',
        command: { verb: name },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { cleared: 'all' } },
      };
    }

    case 'picture':
      return { outcome: 'apply', command: { verb: name }, ack: { v: PROTOCOL, ok: true, id, verb: name, changed: {} } };

    case 'report_state': {
      /* PERFORMS A REPORT, DOES NOT ANSWER ONE. The ack says the push was
         ordered; the state itself goes to /api/earth/view, which is where every
         other reader already looks. A verb that RETURNED the state would make
         this an asking door, which is the one line this file holds.

         THE FAULT THIS WAS CUT FOR: the pane pushes only when its state
         CHANGES, so a globe nobody has touched for a minute reports an age past
         VIEW_STALE_MS and a reader is told to distrust a description that is
         exactly right. Measured on the rig: reports aged 47s then 67s, the
         second carrying the distrust warning, on a still globe. */
      return {
        outcome: 'apply',
        command: { verb: name },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: {} },
      };
    }

    case 'set_layer_params': {
      const { layer, params } = message as { layer?: unknown; params?: unknown };

      if (typeof layer !== 'string' || layer.trim() === '') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', 'layer must be a non-empty string'),
          deliverAck: true,
        };
      }
      if (!ctx.knownLayerIds.includes(layer)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'unknown_layer', `this app has no layer called ${layer}`),
          deliverAck: true,
        };
      }
      /* A layer that takes no parameters is refused BY ITS OWN NAME rather than
         accepted and ignored. Accepting it would ack `ok` for a frame that
         changed nothing, which is the quiet success set_layers had to be fixed
         for. */
      if (!(ctx.parameterisedLayerIds ?? []).includes(layer)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'layer_not_parameterised', `${layer} does not take parameters`),
          deliverAck: true,
        };
      }
      if (params === null || typeof params !== 'object' || Array.isArray(params)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_params', 'params must be an object'),
          deliverAck: true,
        };
      }

      const raw = params as Record<string, unknown>;
      const text = (key: string): string | null | 'bad' => {
        const value = raw[key];
        if (value === undefined || value === null || value === '') return null;
        if (typeof value !== 'string') return 'bad';
        if (value.length > MAX_PARAM_TEXT) return 'bad';
        return value;
      };

      const place = text('place');
      const topic = text('topic');
      const since = text('since');
      const countryRaw = text('country');
      for (const [key, value] of [['place', place], ['topic', topic], ['since', since], ['country', countryRaw]] as const) {
        if (value === 'bad') {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'invalid_params', `${key} must be a string of at most ${MAX_PARAM_TEXT} characters`),
            deliverAck: true,
          };
        }
      }

      /* The box is validated by the SAME function fit_bounds uses, so a box
         this door accepts for framing and a box it accepts for asking can
         never diverge. */
      let bbox: Bbox | null = null;
      if (raw.bbox !== undefined && raw.bbox !== null) {
        const problems = bboxProblems(raw.bbox);
        if (problems.length) {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'invalid_params', problems.join('; ')),
            deliverAck: true,
          };
        }
        bbox = raw.bbox as Bbox;
      }

      /* An ISO 3166-1 alpha-2 code, for the upstreams that filter by country
         rather than by area. Validated here so a two-letter typo is refused by
         name instead of becoming a request nobody can explain. */
      let country: string | null = null;
      if (countryRaw !== null && countryRaw !== 'bad') {
        if (!/^[A-Za-z]{2}$/.test(countryRaw)) {
          return {
            outcome: 'refuse',
            ack: refusal(id, name, 'invalid_params', `country must be an ISO 3166-1 alpha-2 code, got ${JSON.stringify(countryRaw)}`),
            deliverAck: true,
          };
        }
        country = countryRaw.toUpperCase();
      }

      if (place === null && bbox === null && country === null) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_params', 'name a place, a bbox or a country; a parameterised layer with no scope asks nothing'),
          deliverAck: true,
        };
      }

      const resolved = {
        place: place as string | null,
        bbox,
        country,
        topic: topic as string | null,
        since: since as string | null,
      };
      return {
        outcome: 'apply',
        command: { verb: name, layer, params: resolved },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { layer, params: resolved } },
      };
    }

    case 'select_feature': {
      /* This door OPENS a pin — it performs, and does not answer what the pin
         says. The contents travel out in the state report like everything
         else (see report_state); a verb that answered too would make this an
         asking door, which report_state's own comment says is the one line
         this file holds. */
      const { layer, featureId } = message as { layer?: unknown; featureId?: unknown };

      if (typeof layer !== 'string' || layer.trim() === '') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', 'layer must be a non-empty string'),
          deliverAck: true,
        };
      }
      if (!ctx.knownLayerIds.includes(layer)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'unknown_layer', `this app has no layer called ${layer}`),
          deliverAck: true,
        };
      }
      if (typeof featureId !== 'string' || featureId.trim() === '') {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', 'featureId must be a non-empty string'),
          deliverAck: true,
        };
      }

      return {
        outcome: 'apply',
        command: { verb: name, layer, featureId },
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { layer, featureId } },
      };
    }

    case 'drop_pin': {
      // fly_to's coordinate rule and words: the sender resolved the place, and
      // this door does not geocode.
      const { lat, lng, label, pinId, tag } = message as { lat?: unknown; lng?: unknown; label?: unknown; pinId?: unknown; tag?: unknown };
      const okLat = typeof lat === 'number' && Number.isFinite(lat) && Math.abs(lat) <= 90;
      const okLng = typeof lng === 'number' && Number.isFinite(lng) && Math.abs(lng) <= 180;
      if (!okLat || !okLng) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'invalid_coordinates', 'drop_pin takes a finite lat (-90..90) and lng (-180..180); this door does not resolve place names'),
          deliverAck: true,
        };
      }
      // Refused rather than coerced, as draw_shape's name is: String(42) on the
      // map, acked ok, is the quiet success this door refuses everywhere.
      if (label !== undefined && label !== null && (typeof label !== 'string' || label.length > MAX_PARAM_TEXT)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', `label must be a string of at most ${MAX_PARAM_TEXT} characters, got ${typeof label === 'string' ? `${label.length} characters` : typeof label}`),
          deliverAck: true,
        };
      }
      if (pinId !== undefined && pinId !== null
        && (typeof pinId !== 'string' || pinId.trim() === '' || pinId.length > MAX_PARAM_TEXT)) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'malformed', `pinId must be a non-empty string of at most ${MAX_PARAM_TEXT} characters`),
          deliverAck: true,
        };
      }

      const itsTag = tag === undefined || tag === null ? null : readTag(tag);
      if (typeof itsTag === 'string') {
        return { outcome: 'refuse', ack: refusal(id, name, 'malformed', itsTag), deliverAck: true };
      }

      // The ack is built here, before the React side runs, so a pin sent with
      // no id is named from its place: the ack can say which pin it made, and a
      // second drop on the same place moves that pin.
      const pinned = typeof pinId === 'string' ? pinId : `pin:${lat.toFixed(5)},${lng.toFixed(5)}`;
      const pinLabel = typeof label === 'string' && label !== '' ? label : null;
      // A drop on a held id, or on a place that holds a pin, moves it: never new.
      if (!ctx.pinIds.has(pinned) && ctx.pinIds.size >= MAX_PINS) {
        return {
          outcome: 'refuse',
          ack: refusal(id, name, 'too_many_pins', `the globe holds ${ctx.pinIds.size} pins and takes at most ${MAX_PINS}; drop on a held pinId to move one, or clear_shapes lifts them all`),
          deliverAck: true,
        };
      }
      return {
        outcome: 'apply',
        command: { verb: name, pinId: pinned, lat, lng, label: pinLabel, ...(itsTag === null ? {} : { tag: itsTag }) },
        // What CHANGED, and nothing about what is at the place.
        ack: { v: PROTOCOL, ok: true, id, verb: name, changed: { pinned, lat, lng } },
      };
    }
  }
}

/**
 * Bounded, and coalescing on fly_to. A fly is a 2000ms animation, so a queued
 * run of them would make the map thrash for minutes; the newest target is the
 * only one anybody wanted. Every other verb is cheap and stays FIFO.
 */
export class ControlQueue {
  private items: Command[] = [];

  constructor(private readonly max: number = MAX_QUEUE) {}

  get size(): number {
    return this.items.length;
  }

  /** False when the queue is full, so the caller can refuse by name. */
  push(command: Command): boolean {
    if (command.verb === 'fly_to') {
      const pending = this.items.findIndex(item => item.verb === 'fly_to');
      if (pending >= 0) {
        this.items[pending] = command;
        return true;
      }
    }
    if (this.items.length >= this.max) return false;
    this.items.push(command);
    return true;
  }

  drain(): Command[] {
    const drained = this.items;
    this.items = [];
    return drained;
  }
}

export interface DoorOptions {
  allowedOrigins: readonly string[];
  /** Read at call time so the handler never serves a stale snapshot. */
  readContext: () => DoorContext;
  /** `answer`: with `picture` alone, whose answer the map makes. */
  apply: (command: Command, answer?: Answer) => void;
  /** Orders that the page before this one had carried out: once more, before anybody is heard (lib/kept-stand.ts). */
  first?: readonly Command[];
  /** Told of each order once it has been carried out. */
  taken?: (command: Command) => void;
  /** Defaults to the window's own search string. */
  search?: string;
}

/**
 * Installs the message listener, but only when the flag is present. Returns the
 * teardown. When the door is shut this installs nothing and returns a no-op, so
 * the caller can bind it unconditionally.
 */
/**
 * THE DOOR SAYS WHEN THE GLOBE IS READY (Dec 3 ride, G1 on a fresh page).
 * The parent opens this frame and posts its first verb at once. Posted before
 * the door was listening, the verb was lost; applied while the map was still
 * settling (its first draw, the globe's resting tilt), it was overrun and the
 * camera was moved off the place. So the parent holds its verbs until it hears
 * this, and the page says it once the map has SETTLED (lib/map-settled.ts),
 * not when the door is installed.
 *
 * Posted to each allowlisted origin, never '*': the browser delivers only the
 * copy whose origin matches the parent's, so no stranger hears it. It carries
 * no `verb`, so a parent that predates it reads it as not an ack and ignores it.
 * Shut door or unframed page: there is nobody to tell.
 */
export const READY_MESSAGE = { v: PROTOCOL, ready: true } as const;

export function announceDoorReady(
  win: Window,
  opts: { allowedOrigins: readonly string[]; search?: string },
): void {
  tellParent(win, opts, { ...READY_MESSAGE });
}

/**
 * He clicked the open tag of a pin: that one is his choice. The parent sent the
 * pin and knows what stands behind it, so it hears the pin's id and no more.
 */
export function announcePicked(
  win: Window,
  opts: { allowedOrigins: readonly string[]; search?: string },
  pinId: string,
): void {
  tellParent(win, opts, { v: PROTOCOL, picked: pinId });
}

/** One word to the page that frames this one, one copy for each origin the door answers. */
function tellParent(win: Window, opts: { allowedOrigins: readonly string[]; search?: string }, word: object): void {
  if (!isDoorOpen(opts.search ?? win.location?.search ?? '')) return;
  const parent = win.parent as { postMessage?: (data: unknown, origin: string) => void } | null;
  if (parent === null || parent === undefined || (parent as unknown) === win) return;
  for (const origin of opts.allowedOrigins) {
    try { parent.postMessage?.(word, origin); } catch { /* parent went away */ }
  }
}

export function installControlDoor(win: Window, opts: DoorOptions): () => void {
  const search = opts.search ?? win.location?.search ?? '';
  if (!isDoorOpen(search)) return () => { /* door shut: nothing was installed */ };

  const queue = new ControlQueue();
  const answers = new WeakMap<Command, Answer>();
  let flushScheduled = false;
  let stopped = false;

  for (const command of opts.first ?? []) {
    opts.apply(command);
    opts.taken?.(command);
  }

  const flush = () => {
    flushScheduled = false;
    if (stopped) return;
    for (const command of queue.drain()) {
      const answer = answers.get(command);
      if (answer) opts.apply(command, answer);
      else opts.apply(command);
      opts.taken?.(command);
    }
  };

  const reply = (event: MessageEvent, ack: Ack) => {
    const source = event.source as { postMessage?: (data: unknown, origin: string) => void } | null;
    // Targeted at the origin the message came from, never '*': a wildcard would
    // hand the ack to whatever happens to be listening.
    try { source?.postMessage?.(ack, event.origin); } catch { /* parent went away */ }
  };

  const onMessage = (event: MessageEvent) => {
    if (stopped) return;

    const trusted =
      isOriginAllowed(event.origin, opts.allowedOrigins) &&
      // Unembedded, window.parent === window, so anything running on this page
      // could post with this page's own origin and pass an allowlist that
      // happens to contain it. A verb has to come from another window.
      event.source !== null &&
      event.source !== win;

    const decision = planVerb(event.data, trusted, opts.readContext());

    if (decision.outcome === 'ignore') return;
    if (decision.outcome === 'refuse') {
      if (decision.deliverAck) reply(event, decision.ack);
      return;
    }

    if (!queue.push(decision.command)) {
      reply(event, refusal(
        decision.ack.id,
        decision.command.verb,
        'queue_overflow',
        `more than ${MAX_QUEUE} verbs are already waiting; this one was not applied`,
      ));
      return;
    }

    reply(event, decision.ack);
    if (decision.command.verb === 'picture') {
      const { source, origin } = event as { source: { postMessage?: (data: unknown, origin: string, transfer?: Transferable[]) => void } | null; origin: string };
      // To the same window and origin as the ack. It carries no `verb`, so a reader of acks takes it for none.
      answers.set(decision.command, (more, transfer) => {
        try { source?.postMessage?.({ v: PROTOCOL, id: decision.ack.id, ...more }, origin, transfer); } catch { /* parent went away */ }
      });
    }
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flush);
    }
  };

  win.addEventListener('message', onMessage);
  return () => {
    stopped = true;
    win.removeEventListener('message', onMessage);
  };
}

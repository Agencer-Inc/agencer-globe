import { NextRequest } from 'next/server';
import { jsonUtf8 } from '@/lib/json-utf8';
import { processSingleton } from '@/lib/process-singleton';
import { earthServerEnabled, EARTH_SERVER_FLAG } from '@/lib/earth/settings';
import { DEFAULT_ACTIVE_LAYERS, LAYER_IDS } from '@/lib/layers-catalog';

/**
 * OSIRIS earth server — WHAT THE GLOBE IS SHOWING RIGHT NOW.
 *
 * Every other door here answers about the WORLD. This one answers about the
 * SCREEN, and nothing could before it.
 *
 * THE FAULT THIS WAS CUT FOR, read across two logs. The pane had fetched
 * worldnews for Warsaw and drawn it. The operator hid the layer and asked the
 * brain about Warsaw — a deliberate test of whether the tool path would reuse
 * what was already there. Nothing in the system could answer "is it already
 * loaded?", because the browser's state existed only in the browser. So the
 * brain spent a fresh metered call, waited twenty-five seconds, and reported
 * the globe unreachable while the globe was busy answering.
 *
 * chooseProvider now reuses the SERVER's probe cache, which covers the case
 * where an answer is still warm. This covers the other half: which layers are
 * actually up, what they were asked about, how many rows they are holding, and
 * where the camera is pointed. A caller that can read this does not have to buy
 * an answer to find out it already had one.
 *
 * WHY THE PANE PUSHES RATHER THAN THE SERVER INFERRING. The server cannot know
 * which layers are toggled on: that is browser state, and inferring it from
 * which routes have been fetched would report a layer as visible because it was
 * fetched once an hour ago and switched off since. So the pane reports, and
 * what it reports carries an age. A reader is told how old it is rather than
 * being left to assume it is current — and told plainly when NO pane has ever
 * reported, which is not the same as a globe showing nothing.
 *
 * NOT AUTHENTICATED, AND SAYING SO. This is view state, not data: which layers
 * are on and where the camera is. It carries no rows, no credentials and
 * nothing a vendor metered. The pane is an anonymous page and has no identity
 * to send, which is the same reason /api/probe/layer names itself rather than
 * pretending. A deployment that needs this private must put auth in front of it.
 */

/** Past this, what the pane last said is history rather than a description. */
export const VIEW_STALE_MS = 60_000;

export interface GlobeViewState {
  /** Layer id -> on. Only ids in the catalogue vocabulary are kept. */
  layers: Record<string, boolean>;
  /** Rows currently drawn per layer, as the pane counts them. */
  counts: Record<string, number>;
  camera: { lat: number; lng: number; zoom: number } | null;
  /** What each parameterised layer was last asked about. */
  asked: Record<string, { provider?: string; place?: string; topic?: string; sources?: string[] }>;
  /** Epoch ms the pane reported. */
  at: number;
}

const state = processSingleton<{ current: GlobeViewState | null }>(
  'earth.view.state',
  () => ({ current: null }),
);

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;

/**
 * Read a reported body into state, keeping only what this server recognises.
 *
 * Exported and pure so the shape is pinned without a request. An unknown layer
 * id is DROPPED rather than stored: the catalogue is the vocabulary, and a pane
 * on an older build must not be able to teach this server a layer that no
 * longer exists.
 */
export function readViewState(body: unknown, at: number): GlobeViewState {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  const layers: Record<string, boolean> = {};
  const reported = (b.layers && typeof b.layers === 'object' ? b.layers : {}) as Record<string, unknown>;
  for (const id of LAYER_IDS) {
    if (id in reported) layers[id] = Boolean(reported[id]);
  }

  const counts: Record<string, number> = {};
  const rawCounts = (b.counts && typeof b.counts === 'object' ? b.counts : {}) as Record<string, unknown>;
  for (const id of LAYER_IDS) {
    const n = num(rawCounts[id]);
    if (n !== null && n >= 0) counts[id] = Math.floor(n);
  }

  const cam = (b.camera && typeof b.camera === 'object' ? b.camera : null) as Record<string, unknown> | null;
  const lat = cam ? num(cam.lat) : null;
  const lng = cam ? num(cam.lng) : null;
  const zoom = cam ? num(cam.zoom) : null;

  const asked: GlobeViewState['asked'] = {};
  const rawAsked = (b.asked && typeof b.asked === 'object' ? b.asked : {}) as Record<string, unknown>;
  for (const id of LAYER_IDS) {
    const row = rawAsked[id];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const sources = Array.isArray(r.sources)
      ? r.sources.filter((s): s is string => typeof s === 'string')
      : undefined;
    asked[id] = {
      ...(str(r.provider) ? { provider: str(r.provider) } : {}),
      ...(str(r.place) ? { place: str(r.place) } : {}),
      ...(str(r.topic) ? { topic: str(r.topic) } : {}),
      ...(sources && sources.length ? { sources } : {}),
    };
  }

  return {
    layers,
    counts,
    camera: lat !== null && lng !== null && zoom !== null ? { lat, lng, zoom } : null,
    asked,
    at,
  };
}

/** The pane says what it is showing. */
export async function POST(request: NextRequest) {
  if (!earthServerEnabled()) {
    return jsonUtf8(
      { ok: false, refusal: 'disabled', detail: `Set ${EARTH_SERVER_FLAG}=1 to arm the earth server.` },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonUtf8({ ok: false, refusal: 'malformed', detail: 'Body must be JSON.' }, { status: 400 });
  }

  state.current = readViewState(body, Date.now());
  return jsonUtf8({ ok: true, at: state.current.at }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Anyone asks what is on screen.
 *
 * Answers `ok: true` with `reported: false` when no pane has spoken — which is
 * a true statement about what this server knows, and quite different from a
 * globe that is showing nothing. A caller that cannot tell those apart will
 * tell a user their map is empty when it is simply not being watched.
 */
export async function GET() {
  if (!earthServerEnabled()) {
    return jsonUtf8(
      { ok: false, refusal: 'disabled', detail: `Set ${EARTH_SERVER_FLAG}=1 to arm the earth server.` },
      { status: 503 },
    );
  }

  const now = Date.now();
  const view = state.current;

  if (!view) {
    return jsonUtf8({
      ok: true,
      reported: false,
      detail: 'No pane has reported its view to this server. That is not the same as a globe showing nothing — nobody may be watching, or the page may predate this door.',
      knownLayers: LAYER_IDS,
      defaults: DEFAULT_ACTIVE_LAYERS,
      timestamp: new Date(now).toISOString(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  }

  const ageMs = now - view.at;
  const on = Object.entries(view.layers).filter(([, v]) => v).map(([k]) => k);

  return jsonUtf8({
    ok: true,
    reported: true,
    /* Said rather than left to be inferred from a timestamp: a reader deciding
       whether to trust this should not have to do the subtraction. */
    ageMs,
    stale: ageMs > VIEW_STALE_MS,
    layersOn: on,
    layers: view.layers,
    counts: view.counts,
    camera: view.camera,
    asked: view.asked,
    knownLayers: LAYER_IDS,
    timestamp: new Date(now).toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Test seam. Never called by the app. */
export function clearViewState(): void {
  state.current = null;
}

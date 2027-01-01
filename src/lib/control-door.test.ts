// @vitest-environment happy-dom
//
// The rest of the repo's suite runs under `node` (vitest.config.ts). The door
// installs a window listener, so its pins need a DOM or they would be asserting
// against a hand-rolled fake window — a test whose green is guaranteed by its
// own stub is not a test (Law 31).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACTIVE_LAYERS } from './layers-catalog';
import { LOOKS } from './look';
import { OWN_ROWS } from './own-rows.fixture';
import {
  ControlQueue,
  DEFAULT_ALLOWED_ORIGINS,
  FIT_MAX_ZOOM,
  FIT_PADDING,
  MAX_PARAM_TEXT,
  MAX_PINS,
  MAX_QUEUE,
  MAX_SHAPE_POINTS,
  PROTOCOL,
  type Answer,
  type Command,
  type DoorContext,
  announceDoorReady,
  announcePicked,
  installControlDoor,
  isDoorOpen,
  isOriginAllowed,
  parseAllowedOrigins,
  planVerb,
  shapeProblems,
  VIEW_LAYERS,
} from './control-door';

const PARENT = 'https://app.example.test';

/** Every layer key the app really has, abbreviated to the ones under test. */
const ctx = (over: Partial<DoorContext> = {}): DoorContext => ({
  knownLayerIds: ['flights', 'maritime', 'cctv', 'day_night', 'terrain_3d', 'terrain_elevation', 'cf_outages'],
  capabilities: { cloudflare: false },
  cameraIds: new Set(['il-israel-multicam', 'nl-a10-west']),
  pinIds: new Set(),
  ...over,
});

const msg = (over: Record<string, unknown> = {}) => ({ v: PROTOCOL, id: 'r1', ...over });

/**
 * Accepted verbs are applied on a scheduled flush, not inside the message
 * handler, because that is the only way a bounded queue can coalesce a burst
 * that arrives as separate events. Pins that assert on `apply` wait for it.
 * This waits for the flush; it does not weaken what is asserted after it.
 */
const flush = () => Promise.resolve();

afterEach(() => vi.restoreAllMocks());

describe('the flag arms the door', () => {
  it('is shut with no flag, and open with one', () => {
    expect(isDoorOpen('')).toBe(false);
    expect(isDoorOpen('?layers=cctv,maritime')).toBe(false);
    expect(isDoorOpen('?control=1')).toBe(true);
    expect(isDoorOpen('?layers=cctv&control=1')).toBe(true);
  });

  it('reads the flag as presence, so it cannot disagree with the header rule', () => {
    // next.config.ts gates the framing exception on Next's `has: [{type:
    // 'query'}]`, which can only test presence. If the door treated ?control=0
    // as shut, that URL would open framing while leaving the listener
    // uninstalled — half-armed, with the two halves disagreeing.
    for (const search of ['?control', '?control=', '?control=0', '?control=false', '?control=yes']) {
      expect(isDoorOpen(search)).toBe(true);
    }
  });

  it('installs no listener at all when the flag is absent', async () => {
    const win = window as unknown as Window;
    const add = vi.spyOn(win, 'addEventListener');
    const apply = vi.fn();

    const stop = installControlDoor(win, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?layers=cctv',
    });

    expect(add).not.toHaveBeenCalledWith('message', expect.anything(), expect.anything());

    // A verb posted at a disarmed door changes nothing.
    win.dispatchEvent(new MessageEvent('message', {
      data: msg({ verb: 'set_projection', projection: 'mercator' }),
      origin: PARENT,
    }));
    await flush();
    expect(apply).not.toHaveBeenCalled();
    stop();
  });
});

describe('the allowlist', () => {
  it('falls back to the localhost default and splits a configured list', () => {
    expect(parseAllowedOrigins(undefined)).toEqual([...DEFAULT_ALLOWED_ORIGINS]);
    expect(parseAllowedOrigins('   ')).toEqual([...DEFAULT_ALLOWED_ORIGINS]);
    expect(parseAllowedOrigins(`${PARENT}, https://two.test `)).toEqual([PARENT, 'https://two.test']);
  });

  it('drops entries that could inject a CSP directive', () => {
    // next.config.ts interpolates this list into frame-ancestors. An entry
    // carrying a `;` would close that directive and append its own, so a typo
    // in an env var could rewrite the page's security policy.
    expect(parseAllowedOrigins(`${PARENT}, https://evil.test; script-src *`)).toEqual([PARENT]);
    expect(parseAllowedOrigins(`${PARENT}/some/path`)).toEqual([]);
    expect(parseAllowedOrigins(`${PARENT}/`)).toEqual([]);
    expect(parseAllowedOrigins('javascript:alert(1)')).toEqual([]);
    expect(parseAllowedOrigins('not a url')).toEqual([]);
  });

  it('fails closed when everything configured is invalid, never back to localhost', () => {
    // Falling back would leave the door open to an origin the operator never
    // named. Empty means nothing is framed and nothing is answered, which is
    // visible and safe (Law 5).
    expect(parseAllowedOrigins('garbage')).toEqual([]);
    expect(parseAllowedOrigins(undefined)).toEqual([...DEFAULT_ALLOWED_ORIGINS]);
  });

  it('matches on exact origin, never on a prefix', () => {
    expect(isOriginAllowed(PARENT, [PARENT])).toBe(true);
    expect(isOriginAllowed('https://app.example.test.evil.test', [PARENT])).toBe(false);
    expect(isOriginAllowed('http://app.example.test', [PARENT])).toBe(false);
    expect(isOriginAllowed('null', [PARENT])).toBe(false);
  });

  it('refuses an unlisted origin by name, changes nothing, and does not reply', () => {
    const decision = planVerb(msg({ verb: 'set_projection', projection: 'mercator' }), false, ctx());

    expect(decision.outcome).toBe('refuse');
    if (decision.outcome !== 'refuse') throw new Error('unreachable');
    expect(decision.ack.ok).toBe(false);
    if (decision.ack.ok) throw new Error('unreachable');
    expect(decision.ack.refused).toBe('origin_not_allowed');
    // Never ack a stranger: this page also hosts third-party camera iframes
    // that post at it, and replying would make the door a reflector.
    expect(decision.deliverAck).toBe(false);
  });

  it('drives nothing when the posting origin is not on the allowlist', async () => {
    const apply = vi.fn();
    const stop = installControlDoor(window as unknown as Window, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?control=1',
    });

    window.dispatchEvent(new MessageEvent('message', {
      data: msg({ verb: 'set_projection', projection: 'mercator' }),
      origin: 'https://evil.test',
    }));

    await flush();
    expect(apply).not.toHaveBeenCalled();
    stop();
  });
});

describe('layers by id', () => {
  it('refuses an unknown layer id by name', () => {
    const d = planVerb(msg({ verb: 'set_layers', on: ['flights', 'chemtrails'] }), true, ctx());
    expect(d.outcome).toBe('refuse');
    if (d.outcome !== 'refuse') throw new Error('unreachable');
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('unknown_layer');
    expect(d.ack.detail).toContain('chemtrails');
    expect(d.deliverAck).toBe(true);
  });

  it('refuses a layer this deployment has no credentials for', () => {
    const d = planVerb(msg({ verb: 'set_layers', on: ['cf_outages'] }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('layer_unavailable');
    expect(d.ack.detail).toContain('cloudflare');
  });

  it('refuses a non-array payload instead of acking success for doing nothing', () => {
    const d = planVerb(msg({ verb: 'set_layers', on: 'flights' }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('malformed');
    expect(d.ack.detail).toContain('on');
  });

  it('accepts known ids and acks exactly what it turned on and off', () => {
    const d = planVerb(msg({ verb: 'set_layers', on: ['flights'], off: ['cctv'] }), true, ctx());
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'set_layers', on: ['flights'], off: ['cctv'] });
    if (!d.ack.ok) throw new Error('unreachable');
    expect(d.ack.changed).toEqual({ on: ['flights'], off: ['cctv'] });
    expect(d.ack.id).toBe('r1');
  });
});

describe('fly to a coordinate', () => {
  // Replaces the card's "stops the idle spin" pin, which asserted against dead
  // code: the spin is gated on demoMode (OsirisMap.tsx:224) and nothing in src/
  // ever calls setDemoMode. This pins the path the verb actually drives — the
  // flyToLocation prop effect at OsirisMap.tsx:2311-2313.
  it('carries the target through to the flyTo command and names it in the ack', () => {
    const d = planVerb(msg({ verb: 'fly_to', lat: 32.0853, lng: 34.7818, zoom: 11 }), true, ctx());
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'fly_to', lat: 32.0853, lng: 34.7818, zoom: 11 });
    if (!d.ack.ok) throw new Error('unreachable');
    expect(d.ack.changed).toEqual({ lat: 32.0853, lng: 34.7818, zoom: 11 });
  });

  it('takes coordinates only, and refuses a place name rather than guessing', () => {
    // The door does not geocode. 313-21 resolves place -> lat/lng before sending.
    const d = planVerb(msg({ verb: 'fly_to', place: 'Tel Aviv' }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('invalid_coordinates');
  });

  it('refuses a zoom that was sent but is out of range, rather than dropping it', () => {
    // Silently omitting it would ack ok for a camera move that ignored half
    // the request. An ABSENT zoom is still fine and means "keep the current".
    const bad = planVerb(msg({ verb: 'fly_to', lat: 0, lng: 0, zoom: 99 }), true, ctx());
    if (bad.outcome !== 'refuse') throw new Error(`expected refuse, got ${bad.outcome}`);
    if (bad.ack.ok) throw new Error('unreachable');
    expect(bad.ack.detail).toContain('zoom');

    const absent = planVerb(msg({ verb: 'fly_to', lat: 0, lng: 0 }), true, ctx());
    expect(absent.outcome).toBe('apply');
  });

  it('refuses coordinates off the globe', () => {
    for (const bad of [{ lat: 91, lng: 0 }, { lat: 0, lng: 181 }, { lat: NaN, lng: 0 }]) {
      const d = planVerb(msg({ verb: 'fly_to', ...bad }), true, ctx());
      expect(d.outcome).toBe('refuse');
    }
  });
});

describe('projection', () => {
  it('clears terrain on the way to mercator, as every other route to it does', () => {
    // selectFlatMap (page.tsx:331-332) and the `g` key (page.tsx:437-438) both
    // clear terrain first. A door verb that did not would leave the map in a
    // state no other path can produce (Law 15).
    const d = planVerb(msg({ verb: 'set_projection', projection: 'mercator' }), true, ctx());
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'set_projection', projection: 'mercator', clearTerrain: true });
  });

  it('refuses a projection it does not have', () => {
    const d = planVerb(msg({ verb: 'set_projection', projection: 'flat-earth' }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('invalid_projection');
  });
});

describe('a camera by id', () => {
  it('refuses an unknown camera id by name', () => {
    const d = planVerb(msg({ verb: 'open_camera', cameraId: 'no-such-cam' }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('unknown_camera');
    expect(d.ack.detail).toContain('no-such-cam');
  });

  it('says the catalogue is not ready rather than calling a real camera unknown', () => {
    // The catalogue loads progressively with 15s/30s backoff and only when the
    // cctv layer is on (page.tsx:641), so "not loaded yet" is the normal state
    // early in a session. Reporting it as `unknown_camera` would be a false
    // refusal for a camera that exists (Law 31: a probe that resolves unknown
    // to absent because its return type is a boolean).
    const d = planVerb(msg({ verb: 'open_camera', cameraId: 'il-israel-multicam' }), true, ctx({ cameraIds: null }));
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('camera_catalogue_not_ready');
    expect(d.ack.refused).not.toBe('unknown_camera');
  });

  it('opens a camera the catalogue knows', () => {
    const d = planVerb(msg({ verb: 'open_camera', cameraId: 'nl-a10-west' }), true, ctx());
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'open_camera', cameraId: 'nl-a10-west' });
  });
});

describe('malformed traffic', () => {
  it('ignores the third-party postMessage chatter this page already receives', () => {
    // YouTube camera embeds and @vercel/analytics both post at the parent.
    for (const junk of ['hello', 42, null, { nope: true }, { v: PROTOCOL }]) {
      const d = planVerb(junk, true, ctx());
      expect(d.outcome).not.toBe('apply');
    }
  });

  it('refuses a verb it does not have, by name', () => {
    const d = planVerb(msg({ verb: 'launch_missiles' }), true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('unknown_verb');
    expect(d.ack.detail).toContain('launch_missiles');
  });

  it('refuses a protocol version it does not speak', () => {
    const d = planVerb({ v: 99, id: 'r1', verb: 'set_projection', projection: 'globe' }, true, ctx());
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    if (d.ack.ok) throw new Error('unreachable');
    expect(d.ack.refused).toBe('bad_protocol');
  });
});

describe('the bounded queue', () => {
  it('coalesces fly_to instead of queueing a run of 2000ms animations', () => {
    const q = new ControlQueue();
    q.push({ verb: 'fly_to', lat: 1, lng: 1 });
    q.push({ verb: 'fly_to', lat: 2, lng: 2 });
    q.push({ verb: 'fly_to', lat: 3, lng: 3 });
    expect(q.drain()).toEqual([{ verb: 'fly_to', lat: 3, lng: 3 }]);
  });

  it('keeps other verbs in order', () => {
    const q = new ControlQueue();
    const a: Command = { verb: 'set_layers', on: ['flights'], off: [] };
    const b: Command = { verb: 'open_camera', cameraId: 'nl-a10-west' };
    q.push(a); q.push(b);
    expect(q.drain()).toEqual([a, b]);
  });

  it('refuses past its bound rather than growing without limit', () => {
    const q = new ControlQueue(3);
    expect(q.push({ verb: 'open_camera', cameraId: 'a' })).toBe(true);
    expect(q.push({ verb: 'open_camera', cameraId: 'b' })).toBe(true);
    expect(q.push({ verb: 'open_camera', cameraId: 'c' })).toBe(true);
    expect(q.push({ verb: 'open_camera', cameraId: 'd' })).toBe(false);
    expect(q.size).toBe(3);
    expect(MAX_QUEUE).toBeGreaterThan(0);
  });

  it('empties on drain', () => {
    const q = new ControlQueue();
    q.push({ verb: 'open_camera', cameraId: 'a' });
    q.drain();
    expect(q.size).toBe(0);
    expect(q.drain()).toEqual([]);
  });
});

describe('end to end through a real window', () => {
  it('applies an allowlisted parent\'s verb and acks what changed', async () => {
    const apply = vi.fn();
    const stop = installControlDoor(window as unknown as Window, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?control=1',
    });

    const source = { postMessage: vi.fn() };
    const event = new MessageEvent('message', {
      data: msg({ verb: 'fly_to', lat: 51.5, lng: -0.12, zoom: 9 }),
      origin: PARENT,
    });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);

    await flush();
    expect(apply).toHaveBeenCalledWith({ verb: 'fly_to', lat: 51.5, lng: -0.12, zoom: 9 });
    expect(source.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, id: 'r1', verb: 'fly_to' }),
      PARENT,
    );
    stop();
  });

  it('refuses a verb the page posts at itself, even on an allowlisted origin', async () => {
    // Unembedded, window.parent === window, so a script running on the globe
    // could otherwise post with the page's own origin and drive the map. A verb
    // has to come from another window.
    const apply = vi.fn();
    const stop = installControlDoor(window as unknown as Window, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?control=1',
    });

    const event = new MessageEvent('message', {
      data: msg({ verb: 'set_projection', projection: 'mercator' }),
      origin: PARENT,
    });
    Object.defineProperty(event, 'source', { value: window });
    window.dispatchEvent(event);

    await flush();
    expect(apply).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening after teardown', async () => {
    const apply = vi.fn();
    const stop = installControlDoor(window as unknown as Window, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?control=1',
    });
    // Post a message that WOULD be applied by a live door — allowlisted origin
    // and a real foreign source. Without both, this pin passes against a door
    // that never tore anything down, which is how it read before a mutation
    // run caught it.
    const live = new MessageEvent('message', {
      data: msg({ verb: 'set_projection', projection: 'mercator' }),
      origin: PARENT,
    });
    Object.defineProperty(live, 'source', { value: { postMessage: vi.fn() } });

    window.dispatchEvent(live);
    await flush();
    expect(apply).toHaveBeenCalledTimes(1);

    stop();
    apply.mockClear();
    window.dispatchEvent(live);
    await flush();
    expect(apply).not.toHaveBeenCalled();
  });
});

/**
 * The geometry validator, pinned against shapes built to break each rule, for
 * the same reason bboxProblems and registryProblems are: a validator nobody
 * proved rejects anything is a validator that passes everything (Law 31).
 */
describe('shapeProblems names what is wrong with a geometry, in words', () => {
  const TRIANGLE = [[0, 0], [1, 0], [1, 1]];

  it('accepts each mode at its own minimum', () => {
    expect(shapeProblems('polygon', TRIANGLE)).toEqual([]);
    expect(shapeProblems('line', [[0, 0], [1, 1]])).toEqual([]);
    expect(shapeProblems('rectangle', [[0, 0], [1, 1]])).toEqual([]);
    expect(shapeProblems('circle', [[0, 0], [1, 1]])).toEqual([]);
  });

  it('rejects a mode this app cannot draw', () => {
    expect(shapeProblems('hexagon', TRIANGLE)).not.toEqual([]);
    expect(shapeProblems('', TRIANGLE)).not.toEqual([]);
  });

  /* The minimums are draw.ts's own (minPoints), not a second copy: a polygon
     needs three points to enclose anything and a line needs two to go
     anywhere. A door that accepted fewer would hand the map a shape the
     human-drawn path could never have produced. */
  it('rejects a shape with too few points for its mode, and says the minimum', () => {
    expect(shapeProblems('polygon', [[0, 0], [1, 0]]).join(' ')).toMatch(/3/);
    expect(shapeProblems('line', [[0, 0]]).join(' ')).toMatch(/2/);
  });

  it('rejects coords that are not an array at all', () => {
    for (const bad of [null, undefined, 42, 'x', {}]) {
      expect(shapeProblems('polygon', bad), String(bad)).not.toEqual([]);
    }
  });

  it('names the vertex that was wrong, not just that one was', () => {
    expect(shapeProblems('polygon', [[0, 0], [1, 0], [999, 0]]).join(' ')).toMatch(/vertex 2/);
    expect(shapeProblems('polygon', [[0, 0], [1, 0], [0, 91]]).join(' ')).toMatch(/vertex 2/);
  });

  it('says out loud when a vertex looks like a swapped pair', () => {
    expect(shapeProblems('line', [[0, 0], [22.5, 114.05]]).join(' ')).toMatch(/swapped/);
  });

  /* San Francisco to Tokyo: one line over the Pacific, its longitudes counted
     on past the date line. An area keeps the old bound, for its ring is asked
     what stands inside it. */
  it('lets a line count on over the date line, and no other shape', () => {
    const overThePacific = [[-122.42, 37.77], [-179, 48], [-181, 48], [-220.31, 35.69]];
    expect(shapeProblems('line', overThePacific)).toEqual([]);
    for (const kind of ['polygon', 'rectangle', 'circle']) {
      expect(shapeProblems(kind, overThePacific).join(' '), kind).toMatch(/vertex 2 lng -181 is outside -180\.\.180/);
    }
    expect(shapeProblems('line', [[0, 0], [541, 0]]).join(' ')).toMatch(/vertex 1 lng 541 is outside -540\.\.540/);
    expect(shapeProblems('line', [[0, 0], [-181, 91]]).join(' ')).toMatch(/lat 91/);
  });

  /* MAX_QUEUE bounds how MANY verbs may wait; nothing bounded how big ONE of
     them could be. A ring is rendered as its own maplibre source and layer
     per shape (OsirisMap.tsx:2408), so an unbounded one is an unbounded
     render, not merely an unbounded array. */
  it('rejects a shape past the vertex cap', () => {
    const atCap = Array.from({ length: MAX_SHAPE_POINTS }, (_, i) => [i % 180, 0]);
    expect(shapeProblems('polygon', atCap)).toEqual([]);
    expect(shapeProblems('polygon', [...atCap, [0, 0]])).not.toEqual([]);
  });
});

describe('draw_shape puts a shape on the map', () => {
  it('applies a well-formed polygon and acks what changed', () => {
    const got = planVerb(
      msg({ verb: 'draw_shape', kind: 'polygon', coords: [[0, 0], [1, 0], [1, 1]] }),
      true,
      ctx(),
    );

    expect(got.outcome).toBe('apply');
    if (got.outcome !== 'apply') return;
    expect(got.command).toEqual({
      verb: 'draw_shape',
      kind: 'polygon',
      coords: [[0, 0], [1, 0], [1, 1]],
      name: null,
    });
    expect(got.ack.ok).toBe(true);
  });

  it('carries a name through when one is given', () => {
    const got = planVerb(
      msg({ verb: 'draw_shape', kind: 'line', coords: [[0, 0], [1, 1]], name: 'HK to the mainland' }),
      true,
      ctx(),
    );
    expect(got.outcome).toBe('apply');
    if (got.outcome === 'apply' && got.command.verb === 'draw_shape') {
      expect(got.command.name).toBe('HK to the mainland');
    }
  });

  it('refuses a non-string name rather than stringifying it', () => {
    const got = planVerb(
      msg({ verb: 'draw_shape', kind: 'line', coords: [[0, 0], [1, 1]], name: 42 }),
      true,
      ctx(),
    );
    expect(got.outcome).toBe('refuse');
    if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('malformed');
  });

  it('refuses a bad geometry BY NAME and carries the problems as the detail', () => {
    const got = planVerb(
      msg({ verb: 'draw_shape', kind: 'polygon', coords: [[0, 0], [1, 0]] }),
      true,
      ctx(),
    );

    expect(got.outcome).toBe('refuse');
    if (got.outcome !== 'refuse' || got.ack.ok) return;
    expect(got.ack.refused).toBe('invalid_geometry');
    expect(got.ack.detail.length).toBeGreaterThan(0);
    expect(got.ack.verb).toBe('draw_shape');
  });

  /**
   * The ack says what CHANGED, never what is inside the shape. Answering "what
   * is in here" is the query door's job, and a control ack that carried
   * contents would make the two doors inseparable — the one thing §7 of the
   * black box freezes hardest.
   */
  it('acks what changed and nothing about what is inside it', () => {
    const got = planVerb(
      msg({ verb: 'draw_shape', kind: 'polygon', coords: [[0, 0], [1, 0], [1, 1]] }),
      true,
      ctx(),
    );
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');

    expect(got.ack.changed).toEqual({ kind: 'polygon', points: 3, name: null });
    expect(JSON.stringify(got.ack.changed)).not.toMatch(/count|items|contents|inside|total/);
  });
});

describe('clear_shapes takes them all off again', () => {
  it('applies with no argument at all', () => {
    const got = planVerb(msg({ verb: 'clear_shapes' }), true, ctx());
    expect(got.outcome).toBe('apply');
    if (got.outcome === 'apply') expect(got.command).toEqual({ verb: 'clear_shapes' });
  });

  it('acks that it cleared', () => {
    const got = planVerb(msg({ verb: 'clear_shapes' }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');
    expect(got.ack.changed).toEqual({ cleared: 'all' });
  });
});

describe('the new verbs obey the door the old ones do', () => {
  it('are refused from a stranger, and never acked', () => {
    for (const verb of ['draw_shape', 'clear_shapes']) {
      const got = planVerb(msg({ verb, kind: 'line', coords: [[0, 0], [1, 1]] }), false, ctx());
      expect(got.outcome, verb).toBe('refuse');
      if (got.outcome === 'refuse') {
        expect(got.deliverAck, verb).toBe(false);
        if (!got.ack.ok) expect(got.ack.refused).toBe('origin_not_allowed');
      }
    }
  });

  it('are refused on a protocol mismatch', () => {
    const got = planVerb({ v: 99, id: 'r1', verb: 'clear_shapes' }, true, ctx());
    expect(got.outcome).toBe('refuse');
    if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('bad_protocol');
  });

  /**
   * fly_to coalesces because a fly is a 2000ms animation and only the newest
   * target was ever wanted (control-door.ts:385-389). Two shapes are two
   * shapes: coalescing them would silently drop one the caller asked for and
   * was already acked `ok`.
   */
  it('does NOT coalesce draw_shape the way fly_to does', () => {
    const queue = new ControlQueue();
    const first: Command = { verb: 'draw_shape', kind: 'line', coords: [[0, 0], [1, 1]], name: null };
    const second: Command = { verb: 'draw_shape', kind: 'line', coords: [[2, 2], [3, 3]], name: null };

    expect(queue.push(first)).toBe(true);
    expect(queue.push(second)).toBe(true);
    expect(queue.size).toBe(2);
    expect(queue.drain()).toEqual([first, second]);
  });

  it('still refuses past the queue cap rather than dropping silently', () => {
    const queue = new ControlQueue();
    for (let i = 0; i < MAX_QUEUE; i++) {
      expect(queue.push({ verb: 'clear_shapes' })).toBe(true);
    }
    expect(queue.push({ verb: 'clear_shapes' })).toBe(false);
  });
});

describe('report_state — demands a fresh push, answers nothing itself', () => {
  it('accepts report_state and acks it', () => {
    const d = planVerb(
      msg({ verb: 'report_state' }),
      true,
      ctx({ knownLayerIds: ['day_night'], parameterisedLayerIds: [] }),
    );
    expect(d.outcome).toBe('apply');
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'report_state' });
    expect(d.ack).toMatchObject({ ok: true, verb: 'report_state' });
  });
});

describe('select_feature — opens a pin, does not answer for it', () => {
  it('accepts a known layer and a featureId', () => {
    const d = planVerb(msg({ verb: 'select_feature', layer: 'flights', featureId: 'r42' }), true, ctx());
    expect(d.outcome).toBe('apply');
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'select_feature', layer: 'flights', featureId: 'r42' });
  });

  it('refuses an unknown layer', () => {
    const d = planVerb(msg({ verb: 'select_feature', layer: 'not_a_layer', featureId: 'r42' }), true, ctx());
    expect(d.outcome).toBe('refuse');
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    expect(d.ack.ok).toBe(false);
    if (d.ack.ok) throw new Error('expected ok: false');
    expect(d.ack.refused).toBe('unknown_layer');
  });

  it('refuses a missing featureId', () => {
    const d = planVerb(msg({ verb: 'select_feature', layer: 'flights' }), true, ctx());
    expect(d.outcome).toBe('refuse');
    if (d.outcome !== 'refuse') throw new Error(`expected refuse, got ${d.outcome}`);
    expect(d.ack.ok).toBe(false);
    if (d.ack.ok) throw new Error('expected ok: false');
    expect(d.ack.refused).toBe('malformed');
  });
});

describe('drop_pin — puts a labelled pin at a place, answers nothing about it', () => {
  const TOKYO = { lat: 35.6762, lng: 139.6503 };
  const pin = (over: Record<string, unknown> = {}) =>
    planVerb(msg({ verb: 'drop_pin', ...TOKYO, ...over }), true, ctx());

  it('applies a well-formed order, and its ack says only what changed', () => {
    const d = pin({ label: 'Tokyo', pinId: 'tokyo' });
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({ verb: 'drop_pin', pinId: 'tokyo', ...TOKYO, label: 'Tokyo' });
    expect(d.ack).toEqual({
      v: PROTOCOL, ok: true, id: 'r1', verb: 'drop_pin',
      changed: { pinned: 'tokyo', ...TOKYO },
    });
  });

  /* The ack is built before the React side runs, so a pin with no id is named
     here, from its place: the ack can then say which pin it made, and a second
     drop on the same place moves that pin rather than stacking another. */
  it('names a pin sent with no pinId from its place, at five decimals', () => {
    const first = pin();
    const again = pin({ label: 'Tokyo again' });
    const elsewhere = pin({ lat: 48.8566, lng: 2.3522 });
    if (first.outcome !== 'apply' || again.outcome !== 'apply' || elsewhere.outcome !== 'apply') {
      throw new Error('expected all three applied');
    }
    expect(first.command).toMatchObject({ pinId: 'pin:35.67620,139.65030' });
    expect(first.ack).toMatchObject({ changed: { pinned: 'pin:35.67620,139.65030' } });
    expect(again.command).toMatchObject({ pinId: 'pin:35.67620,139.65030' });
    expect(elsewhere.command).toMatchObject({ pinId: 'pin:48.85660,2.35220' });
  });

  it('reads a pinId sent as null as absent', () => {
    expect(pin({ pinId: null }).ack).toMatchObject({ ok: true, changed: { pinned: 'pin:35.67620,139.65030' } });
  });

  it('reads a missing, null or empty label as no label', () => {
    for (const over of [{}, { label: null }, { label: '' }]) {
      const d = pin(over);
      if (d.outcome !== 'apply') throw new Error(`expected apply for ${JSON.stringify(over)}, got ${d.outcome}`);
      expect(d.command, JSON.stringify(over)).toMatchObject({ label: null });
    }
  });

  it('refuses bad coordinates BY NAME, in words naming the verb', () => {
    const bad: Record<string, unknown>[] = [
      { lat: 95 }, { lng: 200 }, { lat: -90.5 }, { lat: Number.NaN }, { lng: Number.POSITIVE_INFINITY },
      { lat: '35.6762' }, { lat: undefined }, { lng: undefined }, { lng: '139.6503' }, { lng: null },
    ];
    for (const over of bad) {
      const d = pin(over);
      if (d.outcome !== 'refuse') throw new Error(`expected refuse for ${JSON.stringify(over)}, got ${d.outcome}`);
      expect(d.ack, JSON.stringify(over)).toMatchObject({ ok: false, verb: 'drop_pin', refused: 'invalid_coordinates' });
      if (d.ack.ok) throw new Error('expected ok: false');
      expect(d.ack.detail).toMatch(/drop_pin/);
    }
  });

  it('accepts the edges of the coordinate range', () => {
    expect(pin({ lat: 90, lng: -180 }).outcome).toBe('apply');
    expect(pin({ lat: -90, lng: 180 }).outcome).toBe('apply');
  });

  it('refuses a label that is not a string, or longer than 200 characters, as malformed', () => {
    for (const label of [42, true, ['Tokyo'], 'x'.repeat(201)]) {
      expect(pin({ label }).ack, String(label).slice(0, 20)).toMatchObject({ ok: false, refused: 'malformed' });
    }
    expect(pin({ label: 'x'.repeat(200) }).outcome).toBe('apply');
  });

  it('refuses a pinId that is not a string with something in it, or longer than 200 characters', () => {
    for (const pinId of [42, '', '   ', { id: 'a' }, 'p'.repeat(201)]) {
      expect(pin({ pinId }).ack, JSON.stringify(pinId).slice(0, 20)).toMatchObject({ ok: false, refused: 'malformed' });
    }
    expect(pin({ pinId: 'p'.repeat(200) }).outcome).toBe('apply');
  });

  it('refuses a new pin past MAX_PINS by name, and still moves a held one', () => {
    const held = new Set(Array.from({ length: MAX_PINS - 1 }, (_, i) => `p${i}`));
    held.add('pin:35.67620,139.65030');
    const full = ctx({ pinIds: held });

    const fresh = planVerb(msg({ verb: 'drop_pin', ...TOKYO, pinId: 'new-one' }), true, full);
    expect(fresh).toMatchObject({ outcome: 'refuse', deliverAck: true, ack: { ok: false, verb: 'drop_pin', refused: 'too_many_pins' } });
    if (fresh.outcome !== 'refuse' || fresh.ack.ok) throw new Error('expected a refusal');
    expect(fresh.ack.detail).toContain(`holds ${MAX_PINS} pins and takes at most ${MAX_PINS}`);

    // A held id, or a place that already holds a pin, moves that pin: never new.
    expect(planVerb(msg({ verb: 'drop_pin', lat: 1, lng: 1, pinId: 'p0' }), true, full).outcome).toBe('apply');
    expect(planVerb(msg({ verb: 'drop_pin', ...TOKYO }), true, full).outcome).toBe('apply');

    const roomForOne = ctx({ pinIds: new Set([...held].slice(1)) });
    expect(planVerb(msg({ verb: 'drop_pin', ...TOKYO, pinId: 'new-one' }), true, roomForOne).outcome).toBe('apply');
  });

  /* Every pin rides the state report, posted with keepalive, which browsers refuse
     past 64 KiB. A character escapes to six bytes at most, so this is the worst row. */
  it('keeps MAX_PINS of the costliest pin rows inside 48 KiB of the state report', () => {
    const worst = '\u0001'.repeat(MAX_PARAM_TEXT);
    const rows = Array.from({ length: MAX_PINS }, () => ({ id: worst, name: worst, kind: 'pin' }));
    expect(MAX_PINS).toBeGreaterThan(0);
    expect(new TextEncoder().encode(JSON.stringify(rows)).length).toBeLessThanOrEqual(48 * 1024);
  });

  it('takes the tag that he can click; the address of its page is the parent\'s, and is not kept', () => {
    const tag = { n: 2, name: 'Casa Lirio', price: '$165', note: '12 min, 3.1 miles', page: true };
    expect(pin({ pinId: 'his-list-2', tag })).toMatchObject({ outcome: 'apply', command: { verb: 'drop_pin', pinId: 'his-list-2', tag } });
    const d = pin({ tag: { name: 'Casa Lirio', price: '', opens: 'https://example.com/' } });
    if (d.outcome !== 'apply' || d.command.verb !== 'drop_pin') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command.tag).toEqual({ n: null, name: 'Casa Lirio', price: null, note: null, page: false });
    for (const none of [undefined, null]) {
      const plain = pin({ tag: none });
      if (plain.outcome !== 'apply') throw new Error(`expected apply, got ${plain.outcome}`);
      expect(plain.command).not.toHaveProperty('tag');
    }
  });

  it('refuses a tag with a wrong part, and says which part it is', () => {
    const wrong: ReadonlyArray<[unknown, string]> = [
      ['Casa Lirio', 'tag must be an object'], [['Casa Lirio'], 'tag must be an object'], [{}, 'tag.name'], [{ name: ' ' }, 'tag.name'], [{ name: 7 }, 'tag.name'],
      [{ name: 'x'.repeat(MAX_PARAM_TEXT + 1) }, 'tag.name'], [{ name: 'x', price: 165 }, 'tag.price'], [{ name: 'x', note: {} }, 'tag.note'],
      [{ name: 'x', n: 0 }, 'tag.n'], [{ name: 'x', n: 1.5 }, 'tag.n'], [{ name: 'x', n: '2' }, 'tag.n'], [{ name: 'x', page: 'https://example.com/' }, 'tag.page'],
    ];
    for (const [tag, says] of wrong) {
      const d = pin({ tag });
      if (d.outcome !== 'refuse' || d.ack.ok) throw new Error(`expected a refusal of ${JSON.stringify(tag)}`);
      expect([d.deliverAck, d.ack.refused, d.ack.detail.includes(says)], JSON.stringify(tag)).toEqual([true, 'malformed', true]);
    }
  });

  it('is refused from a stranger and never acked, and on a protocol mismatch', () => {
    const stranger = planVerb(msg({ verb: 'drop_pin', ...TOKYO }), false, ctx());
    expect(stranger).toMatchObject({ outcome: 'refuse', deliverAck: false, ack: { refused: 'origin_not_allowed' } });
    const mismatch = planVerb({ v: 99, id: 'r1', verb: 'drop_pin', ...TOKYO }, true, ctx());
    expect(mismatch).toMatchObject({ outcome: 'refuse', ack: { refused: 'bad_protocol' } });
  });

  it('PIN DOOR-VERBSET: the verb is reachable, so the unions grew together', () => {
    expect(planVerb(msg({ verb: 'drop_pin' }), true, ctx()).ack)
      .not.toMatchObject({ refused: 'unknown_verb' });
  });

  it('waits in order and is NOT coalesced the way fly_to is', () => {
    const queue = new ControlQueue();
    const first: Command = { verb: 'drop_pin', pinId: 'a', lat: 1, lng: 1, label: null };
    const second: Command = { verb: 'drop_pin', pinId: 'b', lat: 2, lng: 2, label: 'B' };
    expect(queue.push(first)).toBe(true);
    expect(queue.push(second)).toBe(true);
    expect(queue.drain()).toEqual([first, second]);
  });

  it('reaches apply through a real window, and the parent gets the ack', async () => {
    const apply = vi.fn();
    const stop = installControlDoor(window as unknown as Window, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply,
      search: '?control=1',
    });
    const source = { postMessage: vi.fn() };
    const event = new MessageEvent('message', {
      data: msg({ verb: 'drop_pin', ...TOKYO, label: 'Tokyo', pinId: 'tokyo' }),
      origin: PARENT,
    });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);

    await flush();
    expect(apply).toHaveBeenCalledWith({ verb: 'drop_pin', pinId: 'tokyo', ...TOKYO, label: 'Tokyo' });
    expect(source.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, id: 'r1', verb: 'drop_pin', changed: { pinned: 'tokyo', ...TOKYO } }),
      PARENT,
    );
    stop();
  });
});

describe('set_layers only — the anti-overload scope', () => {
  it('turns on exactly what was asked and everything else off', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: ['flights'] }), true, ctx());
    expect(got.outcome).toBe('apply');
    if (got.outcome !== 'apply') return;
    // day_night and the terrain pair are absent: they are how the map LOOKS,
    // not what is on it, and `only` does not govern them.
    expect(got.command).toEqual({
      verb: 'set_layers',
      on: ['flights'],
      off: ['maritime', 'cctv', 'cf_outages'],
    });
  });

  /* An empty list is a real request ("clear the globe"), not a malformed one.
     Refusing it would leave no way to ask for a bare map. */
  it('reads only: [] as every layer off', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: [] }), true, ctx());
    expect(got.outcome).toBe('apply');
    if (got.outcome !== 'apply' || got.command.verb !== 'set_layers') return;
    expect(got.command.on).toEqual([]);
    expect(got.command.off).toEqual(['flights', 'maritime', 'cctv', 'cf_outages']);
  });

  /* Two scopes cannot both be the answer — the rule query.ts applies to
     place/bbox. Merging them would make one of the two a silent no-op. */
  it('refuses only alongside on or off rather than picking one', () => {
    for (const other of [{ on: ['cctv'] }, { off: ['cctv'] }]) {
      const got = planVerb(msg({ verb: 'set_layers', only: ['flights'], ...other }), true, ctx());
      expect(got.outcome).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) {
        expect(got.ack.refused).toBe('malformed');
        expect(got.ack.detail).toContain('exclusive');
      }
    }
  });

  it('refuses an unknown layer in only, by name, the way on and off are', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: ['not_a_layer'] }), true, ctx());
    expect(got.outcome).toBe('refuse');
    if (got.outcome === 'refuse' && !got.ack.ok) {
      expect(got.ack.refused).toBe('unknown_layer');
      expect(got.ack.detail).toContain('not_a_layer');
    }
  });

  it('refuses a capability-gated layer in only, the way on is', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: ['cf_outages'] }), true, ctx());
    expect(got.outcome).toBe('refuse');
    if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('layer_unavailable');
  });

  it('refuses a non-array only rather than collapsing it to empty', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: 'flights' }), true, ctx());
    expect(got.outcome).toBe('refuse');
    if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('malformed');
  });

  /* The ack reports the ids that MOVED, not the shorthand that was typed — a
     caller that only saw `only` back could not tell what went off. */
  it('acks the resolved on/off, not just the shorthand', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: ['flights'] }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');
    expect(got.ack.changed).toEqual({
      only: ['flights'],
      on: ['flights'],
      off: ['maritime', 'cctv', 'cf_outages'],
    });
  });

  /* THE FAULT THIS RULE WAS CUT FOR, measured on the rig: every brain command
     swept the day/night shading off with the data, and no command ever turned
     it back, so the operator's setting looked broken rather than overridden. */
  it('leaves the view layers alone, even when clearing everything', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: [] }), true, ctx());
    if (got.outcome !== 'apply' || got.command.verb !== 'set_layers') throw new Error('expected a set');
    for (const view of ['day_night', 'terrain_3d', 'terrain_elevation']) {
      expect(got.command.off, view).not.toContain(view);
    }
  });

  /* In the app's own window nothing has a menu: each of the three came by a word
     of the person, so the mountains go with "take everything off", and with the
     next question too. They stayed on, and he was told that everything is off. */
  it('sweeps the view layers with the rest where there are no menus', () => {
    for (const only of [[], ['flights'], ['terrain_elevation']]) {
      const got = planVerb(msg({ verb: 'set_layers', only }), true, ctx({ menusOff: true }));
      if (got.outcome !== 'apply' || got.command.verb !== 'set_layers') throw new Error('expected a set');
      expect(got.command.on).toEqual(only);
      for (const view of ['day_night', 'terrain_3d', 'terrain_elevation']) {
        expect(got.command.off.includes(view), `${view} behind only: [${only}]`).toBe(!only.includes(view));
      }
    }
  });

  /* Exempt from the SWEEP, never from control. A caller that names one still
     gets it, in both directions. */
  it('still turns a view layer on when only names it', () => {
    const got = planVerb(msg({ verb: 'set_layers', only: ['day_night'] }), true, ctx());
    if (got.outcome !== 'apply' || got.command.verb !== 'set_layers') throw new Error('expected a set');
    expect(got.command.on).toEqual(['day_night']);
  });

  it('and off when on/off names it', () => {
    const got = planVerb(msg({ verb: 'set_layers', off: ['day_night'] }), true, ctx());
    if (got.outcome !== 'apply' || got.command.verb !== 'set_layers') throw new Error('expected a set');
    expect(got.command.off).toEqual(['day_night']);
  });

  it('leaves plain on/off exactly as they were', () => {
    const got = planVerb(msg({ verb: 'set_layers', on: ['flights'], off: ['cctv'] }), true, ctx());
    expect(got.outcome).toBe('apply');
    if (got.outcome === 'apply') {
      expect(got.command).toEqual({ verb: 'set_layers', on: ['flights'], off: ['cctv'] });
    }
  });
});

describe('fit_bounds — the camera verb that carries its own scale', () => {
  it('applies a good box with the door own defaults', () => {
    const got = planVerb(msg({ verb: 'fit_bounds', bbox: [14.1, 49.0, 24.2, 54.9] }), true, ctx());
    expect(got.outcome).toBe('apply');
    if (got.outcome !== 'apply') return;
    expect(got.command).toEqual({
      verb: 'fit_bounds',
      bbox: [14.1, 49.0, 24.2, 54.9],
      padding: FIT_PADDING,
      maxZoom: FIT_MAX_ZOOM,
    });
  });

  it('carries a caller own padding and maxZoom through', () => {
    const got = planVerb(msg({ verb: 'fit_bounds', bbox: [0, 0, 1, 1], padding: 12, maxZoom: 9 }), true, ctx());
    if (got.outcome !== 'apply' || got.command.verb !== 'fit_bounds') throw new Error('expected a fit');
    expect(got.command.padding).toBe(12);
    expect(got.command.maxZoom).toBe(9);
  });

  /* The box rules are the earth server's own (places.ts bboxProblems), read
     rather than retyped, so the door and the query answers cannot disagree
     about what a box is. These pin that the door actually consults them. */
  it('refuses a malformed box by name, in the earth server words', () => {
    for (const bbox of [undefined, 'poland', [1, 2, 3], [0, 0, 0, 'x'], [0, 0, 200, 1], [0, 10, 1, 5]]) {
      const got = planVerb(msg({ verb: 'fit_bounds', bbox }), true, ctx());
      expect(got.outcome, JSON.stringify(bbox)).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('invalid_bounds');
    }
  });

  /* Clamping would ack `ok` for a frame nobody asked for — the quiet success
     set_layers had to be fixed for. */
  it('refuses a bad padding or maxZoom rather than clamping it', () => {
    for (const over of [{ padding: -1 }, { padding: 'lots' }, { maxZoom: 99 }, { maxZoom: -3 }]) {
      const got = planVerb(msg({ verb: 'fit_bounds', bbox: [0, 0, 1, 1], ...over }), true, ctx());
      expect(got.outcome, JSON.stringify(over)).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('invalid_bounds');
    }
  });

  it('acks the frame it actually asked for', () => {
    const got = planVerb(msg({ verb: 'fit_bounds', bbox: [0, 0, 1, 1] }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');
    expect(got.ack.changed).toEqual({ bbox: [0, 0, 1, 1], padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM });
  });
});

describe('set_chrome — the panels are furniture, not data', () => {
  it('takes an absolute boolean, both ways', () => {
    for (const visible of [true, false]) {
      const got = planVerb(msg({ verb: 'set_chrome', visible }), true, ctx());
      expect(got.outcome, String(visible)).toBe('apply');
      if (got.outcome === 'apply') expect(got.command).toEqual({ verb: 'set_chrome', visible });
    }
  });

  /* No 'toggle', and this is the pin that says so: a toggle's result depends
     on state the caller cannot see, so its ack cannot be true for everyone. */
  it('refuses anything that is not a boolean, including "toggle"', () => {
    for (const visible of [undefined, 'toggle', 1, 0, null, 'true']) {
      const got = planVerb(msg({ verb: 'set_chrome', visible }), true, ctx());
      expect(got.outcome, String(visible)).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('malformed');
    }
  });

  it('acks what the chrome became', () => {
    const got = planVerb(msg({ verb: 'set_chrome', visible: false }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');
    expect(got.ack.changed).toEqual({ visible: false });
  });
});

describe('set_chrome on a page without menus (?menus=none)', () => {
  it('says by name that there is nothing to show', () => {
    const got = planVerb(msg({ verb: 'set_chrome', visible: true }), true, ctx({ menusOff: true }));
    if (got.outcome !== 'refuse' || got.ack.ok) throw new Error('expected a refusal');
    expect(got.ack.refused).toBe('menus_off');
    expect(got.deliverAck).toBe(true);
  });

  it('still takes visible: false, the app\'s first word, and still knows a word it cannot read', () => {
    expect(planVerb(msg({ verb: 'set_chrome', visible: false }), true, ctx({ menusOff: true })).outcome).toBe('apply');
    const got = planVerb(msg({ verb: 'set_chrome', visible: 'toggle' }), true, ctx({ menusOff: true }));
    if (got.outcome !== 'refuse' || got.ack.ok) throw new Error('expected a refusal');
    expect(got.ack.refused).toBe('malformed');
  });
});

describe('the composing verbs obey the door the rest do', () => {
  const each: ReadonlyArray<Record<string, unknown>> = [
    { verb: 'set_layers', only: ['flights'] },
    { verb: 'fit_bounds', bbox: [0, 0, 1, 1] },
    { verb: 'set_chrome', visible: false },
  ];

  it('are refused from a stranger, and never acked', () => {
    for (const body of each) {
      const got = planVerb(msg(body), false, ctx());
      expect(got.outcome, String(body.verb)).toBe('refuse');
      if (got.outcome === 'refuse') {
        expect(got.deliverAck, String(body.verb)).toBe(false);
        if (!got.ack.ok) expect(got.ack.refused).toBe('origin_not_allowed');
      }
    }
  });

  it('are refused on a protocol mismatch', () => {
    for (const body of each) {
      const got = planVerb({ ...body, v: 99, id: 'r1' }, true, ctx());
      expect(got.outcome, String(body.verb)).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('bad_protocol');
    }
  });

  /* fly_to coalesces because a fly is one 2000ms animation. A fit is the same
     kind of move, but the queue has no rule for it — so this pins what the
     queue ACTUALLY does rather than what it might look like it should. */
  it('queues a fit rather than coalescing it', () => {
    const queue = new ControlQueue();
    const first: Command = { verb: 'fit_bounds', bbox: [0, 0, 1, 1], padding: 90, maxZoom: 15 };
    const second: Command = { verb: 'fit_bounds', bbox: [2, 2, 3, 3], padding: 90, maxZoom: 15 };
    expect(queue.push(first)).toBe(true);
    expect(queue.push(second)).toBe(true);
    expect(queue.drain()).toEqual([first, second]);
  });
});

/* The exempt list is hand-kept beside LAYER_REQUIREMENTS, for the same reason:
   this module's imports are three pure files and the catalogue drags the paint
   path with it. Hand-kept means it can rot, so it is pinned against the
   catalogue HERE, where importing it costs nothing. */
describe('the view layers are real layers', () => {
  it('every exempt id exists in the layer state the door validates against', () => {
    for (const id of VIEW_LAYERS) {
      expect(Object.keys(DEFAULT_ACTIVE_LAYERS), id).toContain(id);
    }
  });
});

/* THE GAP THIS CLOSED: the strip's two pairs looked alike and behaved
   differently from the brain's side. 2D/3D moved, because set_projection
   existed; MAP/SAT only ever moved under a mouse, because nothing named the
   basemap. The buttons were never broken — one of them simply had no verb. */
describe('set_basemap — the other half of the view strip', () => {
  it('takes either basemap the strip offers', () => {
    for (const style of ['dark', 'satellite']) {
      const got = planVerb(msg({ verb: 'set_basemap', style }), true, ctx());
      expect(got.outcome, style).toBe('apply');
      if (got.outcome === 'apply') expect(got.command).toEqual({ verb: 'set_basemap', style });
    }
  });

  it('refuses anything else by name', () => {
    for (const style of [undefined, 'hybrid', 'terrain', 1, null, 'Dark']) {
      const got = planVerb(msg({ verb: 'set_basemap', style }), true, ctx());
      expect(got.outcome, String(style)).toBe('refuse');
      if (got.outcome === 'refuse' && !got.ack.ok) expect(got.ack.refused).toBe('invalid_basemap');
    }
  });

  it('acks the basemap it became', () => {
    const got = planVerb(msg({ verb: 'set_basemap', style: 'satellite' }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected an applied verb');
    expect(got.ack.changed).toEqual({ style: 'satellite' });
  });

  /* set_projection clears the terrain layers because every other route to
     mercator does. Painting different imagery implies nothing about what is
     drawn over it, so this verb is exactly its argument and carries no rider. */
  it('carries no consequence the way set_projection does', () => {
    const got = planVerb(msg({ verb: 'set_basemap', style: 'satellite' }), true, ctx());
    if (got.outcome !== 'apply') throw new Error('expected an applied verb');
    expect(Object.keys(got.command)).toEqual(['verb', 'style']);
  });

  it('obeys the door the rest do', () => {
    const stranger = planVerb(msg({ verb: 'set_basemap', style: 'dark' }), false, ctx());
    expect(stranger.outcome).toBe('refuse');
    if (stranger.outcome === 'refuse') {
      expect(stranger.deliverAck).toBe(false);
      if (!stranger.ack.ok) expect(stranger.ack.refused).toBe('origin_not_allowed');
    }
    const old = planVerb({ v: 99, id: 'r1', verb: 'set_basemap', style: 'dark' }, true, ctx());
    if (old.outcome === 'refuse' && !old.ack.ok) expect(old.ack.refused).toBe('bad_protocol');
  });
});

describe('picture: the map as it stands, for the window that holds this page', () => {
  /** A page with its door open, and what the app's window hears. */
  const open = () => {
    const apply = vi.fn(), source = { postMessage: vi.fn() };
    const stop = installControlDoor(window as unknown as Window, { allowedOrigins: [PARENT], search: '?control=1', readContext: ctx, apply });
    const say = async (data: Record<string, unknown>, origin = PARENT) => {
      const event = new MessageEvent('message', { data, origin });
      Object.defineProperty(event, 'source', { value: source });
      window.dispatchEvent(event);
      await flush();
    };
    return { apply, source, say, stop };
  };

  it('is heard at once, and the picture follows by its own word: same window, same origin, same id, handed over', async () => {
    const { apply, source, say, stop } = open();
    await say(msg({ verb: 'picture', id: 'p1' }));
    expect(source.postMessage.mock.calls).toEqual([[{ v: PROTOCOL, ok: true, id: 'p1', verb: 'picture', changed: {} }, PARENT]]);
    const [command, answer] = apply.mock.calls[0] as [Command, Answer], picture = { width: 2 };
    expect(command).toEqual({ verb: 'picture' });
    answer({ picture }, [picture as unknown as Transferable]);
    expect(source.postMessage).toHaveBeenLastCalledWith({ v: PROTOCOL, id: 'p1', picture }, PARENT, [picture]);
    stop();
  });

  it('comes behind a look that was sent before it, and no other verb is handed an answer', async () => {
    const { apply, say, stop } = open();
    await say(msg({ verb: 'set_look', look: 'white' }));
    await say(msg({ verb: 'picture', id: 'p2' }));
    expect(apply.mock.calls.map((call) => [(call[0] as Command).verb, call.length])).toEqual([['set_look', 1], ['picture', 2]]);
    stop();
  });

  it('a stranger gets neither', async () => {
    const { apply, source, say, stop } = open();
    await say(msg({ verb: 'picture', id: 'p3' }), 'https://elsewhere.example');
    expect(apply).not.toHaveBeenCalled();
    expect(source.postMessage.mock.calls.every(([data]) => (data as { ok?: boolean }).ok !== true)).toBe(true);
    stop();
  });
});

describe('set_look: the look of the app on the map that runs', () => {
  it('takes each look of the table, with the ground it stands on or without one', () => {
    for (const look of Object.keys(LOOKS)) {
      const got = planVerb(msg({ verb: 'set_look', look, ground: '#080a14' }), true, ctx());
      if (got.outcome !== 'apply' || !got.ack.ok) throw new Error(`expected ${look} to be worn`);
      expect(got.command).toEqual({ verb: 'set_look', look, ground: '#080a14' });
      expect(got.ack.changed).toEqual({ look, ground: '#080a14' });
      const bare = planVerb(msg({ verb: 'set_look', look }), true, ctx());
      if (bare.outcome !== 'apply') throw new Error(`expected ${look} to be worn without a ground`);
      expect(bare.command).toEqual({ verb: 'set_look', look });
    }
  });

  it('takes a colour of his own, all eight of its row or none of them', () => {
    const { globe } = OWN_ROWS.coral;
    const got = planVerb(msg({ verb: 'set_look', look: 'white', ground: '#ff7f50', colours: { ...globe, more: 'x' } }), true, ctx());
    if (got.outcome !== 'apply' || !got.ack.ok) throw new Error('expected coral to be worn');
    expect(got.command).toEqual({ verb: 'set_look', look: 'white', ground: '#ff7f50', colours: globe });
    for (const colours of [null, 'coral', { ...globe, ink: 'black' }, { sea: '#ff7f50' }]) {
      const no = planVerb(msg({ verb: 'set_look', look: 'white', colours }), true, ctx());
      if (no.outcome !== 'refuse' || no.ack.ok) throw new Error('expected a refusal');
      expect(no.ack.refused).toBe('invalid_look');
    }
  });

  it('keeps the one colour that the eight were made of beside them, and never without them', () => {
    const { globe } = OWN_ROWS.coral;
    const worn = (more: Record<string, unknown>) => {
      const got = planVerb(msg({ verb: 'set_look', look: 'white', ground: '#000000', ...more }), true, ctx());
      return got.outcome === 'apply' ? got.command : got.outcome;
    };
    expect(worn({ colours: globe, colour: '#ff7f50' })).toEqual({ verb: 'set_look', look: 'white', ground: '#000000', colours: globe, colour: '#ff7f50' });
    expect(worn({ colours: globe, colour: 'coral' })).toEqual({ verb: 'set_look', look: 'white', ground: '#000000', colours: globe });
    expect(worn({ colour: '#ff7f50' })).toEqual({ verb: 'set_look', look: 'white', ground: '#000000' });
  });

  it('refuses by name a look that is not in the table, the hologram too', () => {
    for (const look of [undefined, null, 1, '', 'Blue', 'hologram', 'toString']) {
      const got = planVerb(msg({ verb: 'set_look', look, ground: '#080a14' }), true, ctx());
      if (got.outcome !== 'refuse' || got.ack.ok) throw new Error(`expected ${String(look)} to be refused`);
      expect(got.ack.refused).toBe('invalid_look');
      expect(got.ack.detail).toContain(`got ${String(look)}`);
      expect(got.deliverAck).toBe(true);
    }
  });

  it('refuses a ground that is no #rrggbb', () => {
    for (const ground of [null, '', 'white', '#fff', '#12345g', '#1234567', 0, 'url(x)']) {
      const got = planVerb(msg({ verb: 'set_look', look: 'white', ground }), true, ctx());
      if (got.outcome !== 'refuse' || got.ack.ok) throw new Error(`expected ${String(ground)} to be refused`);
      expect(got.ack.refused).toBe('invalid_look');
      expect(got.ack.detail).toContain('#rrggbb');
    }
  });

  it('is refused from a stranger, and never acked', () => {
    const got = planVerb(msg({ verb: 'set_look', look: 'white' }), false, ctx());
    if (got.outcome !== 'refuse' || got.ack.ok) throw new Error('expected a refusal');
    expect(got.deliverAck).toBe(false);
    expect(got.ack.refused).toBe('origin_not_allowed');
  });
});

describe('set_layer_params', () => {
  /** A context that has one parameterised layer and one ordinary one. */
  const pctx = (over: Partial<DoorContext> = {}) => ctx({
    knownLayerIds: ['flights', 'news_probe'],
    parameterisedLayerIds: ['news_probe'],
    ...over,
  });

  const send = (over: Record<string, unknown> = {}, over2: Partial<DoorContext> = {}) =>
    planVerb(msg({ verb: 'set_layer_params', layer: 'news_probe', ...over }), true, pctx(over2));

  it('sets a place on a parameterised layer and acks what changed', () => {
    const d = send({ params: { place: 'paris' } });
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toEqual({
      verb: 'set_layer_params',
      layer: 'news_probe',
      params: { place: 'paris', bbox: null, country: null, topic: null, since: null },
    });
    expect(d.ack).toMatchObject({ ok: true, changed: { layer: 'news_probe' } });
  });

  it('accepts a bbox instead of a place', () => {
    const d = send({ params: { bbox: [19.7, 49.9, 20.2, 50.2], topic: 'flood' } });
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toMatchObject({ params: { bbox: [19.7, 49.9, 20.2, 50.2], topic: 'flood' } });
  });

  /* Refused by its own name rather than accepted and ignored. Accepting it
     would ack `ok` for a frame that changed nothing. */
  it('refuses a layer that takes no parameters, by name', () => {
    const d = send({ layer: 'flights', params: { place: 'paris' } });
    expect(d.outcome).toBe('refuse');
    expect(d.ack).toMatchObject({ ok: false, refused: 'layer_not_parameterised' });
  });

  it('refuses a layer this app does not have', () => {
    const d = send({ layer: 'nope', params: { place: 'paris' } });
    expect(d.ack).toMatchObject({ ok: false, refused: 'unknown_layer' });
  });

  /* A deployment that wired no parameterised layer must refuse rather than
     accept and silently do nothing. */
  it('refuses everything when no layer is parameterised', () => {
    const d = send({ params: { place: 'paris' } }, { parameterisedLayerIds: [] });
    expect(d.ack).toMatchObject({ ok: false, refused: 'layer_not_parameterised' });
  });

  it('refuses params that are not an object', () => {
    for (const params of [null, 'paris', 42, ['paris']]) {
      expect(send({ params }).ack, JSON.stringify(params)).toMatchObject({
        ok: false, refused: 'invalid_params',
      });
    }
  });

  /* A parameterised layer with no scope asks nothing, so a call that names
     neither is a no-op dressed as a command. */
  it('refuses a scope of neither place nor bbox', () => {
    expect(send({ params: {} }).ack).toMatchObject({ ok: false, refused: 'invalid_params' });
    expect(send({ params: { topic: 'floods' } }).ack).toMatchObject({ ok: false, refused: 'invalid_params' });
  });

  /* Validated by the SAME function fit_bounds uses, so a box this door accepts
     for framing and one it accepts for asking cannot diverge. */
  it('refuses a bad bbox with the same words fit_bounds uses', () => {
    const d = send({ params: { bbox: [1, 2, 3] } });
    expect(d.ack).toMatchObject({ ok: false, refused: 'invalid_params' });
    expect((d.ack as { detail: string }).detail).toContain('four');
  });

  it('refuses text that is not a string, or is absurdly long', () => {
    expect(send({ params: { place: 42 } }).ack).toMatchObject({ refused: 'invalid_params' });
    expect(send({ params: { place: 'paris', topic: 'x'.repeat(5000) } }).ack)
      .toMatchObject({ refused: 'invalid_params' });
  });

  it('refuses a layer name that is not a non-empty string', () => {
    for (const layer of [undefined, null, '', 42, {}]) {
      expect(send({ layer, params: { place: 'paris' } }).ack, JSON.stringify(layer))
        .toMatchObject({ ok: false, refused: 'malformed' });
    }
  });

  it('reads an empty string parameter as absent rather than as a value', () => {
    const d = send({ params: { place: 'paris', topic: '', since: '' } });
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toMatchObject({ params: { topic: null, since: null } });
  });

  /* PIN DOOR-VERBSET: the type union, the runtime VERBS list and the Command
     union have to grow together. A verb in the type but not the list is
     unreachable; one in the list but not the union is an unhandled case. */
  it('PIN DOOR-VERBSET: the verb is reachable, so the unions grew together', () => {
    expect(planVerb(msg({ verb: 'set_layer_params' }), true, pctx()).ack)
      .not.toMatchObject({ refused: 'unknown_verb' });
  });
});

describe('set_layer_params: country scope', () => {
  const pctx = () => ctx({
    knownLayerIds: ['flights', 'news_probe'],
    parameterisedLayerIds: ['news_probe'],
  });
  const send = (params: unknown) =>
    planVerb(msg({ verb: 'set_layer_params', layer: 'news_probe', params }), true, pctx());

  /* Several upstreams filter only by country and cannot take a box at all, so
     the verb has to be able to express one. */
  it('accepts a country and upper-cases it', () => {
    const d = send({ country: 'pl' });
    if (d.outcome !== 'apply') throw new Error(`expected apply, got ${d.outcome}`);
    expect(d.command).toMatchObject({ params: { country: 'PL', place: null, bbox: null } });
  });

  it('refuses anything that is not a two-letter code', () => {
    for (const country of ['POL', 'p', '12', 'poland']) {
      expect(send({ country }).ack, String(country)).toMatchObject({
        ok: false, refused: 'invalid_params',
      });
    }
  });

  it('counts a country as a scope, so it is no longer scopeless', () => {
    expect(send({ country: 'PL' }).outcome).toBe('apply');
    expect(send({ topic: 'floods' }).ack).toMatchObject({ refused: 'invalid_params' });
  });
});

describe('the door says when the globe is ready (Dec 3 ride, G1 on a fresh page)', () => {
  // On a fresh page the parent opens this frame and posts its first verb in
  // the same breath. A verb applied while the map is still settling (its first
  // draw, the globe's resting tilt) was overrun by that settling: the camera
  // went to the place and was moved off it. The parent holds its verbs until
  // the door says the globe is ready, and that is said once the map has
  // settled, not when the door is installed.

  /** A framed window: the real happy-dom window for events, a fake parent to
   *  catch what is posted out. */
  const framed = () => {
    const parent = { postMessage: vi.fn() };
    const win = new Proxy(window, {
      get: (t, k) => (k === 'parent' ? parent : Reflect.get(t, k, t)),
    }) as unknown as Window;
    return { win, parent };
  };

  it('installing the door says nothing yet: the map has not settled', () => {
    const { win, parent } = framed();
    const stop = installControlDoor(win, {
      allowedOrigins: [PARENT],
      readContext: () => ctx(),
      apply: vi.fn(),
      search: '?control=1',
    });
    expect(parent.postMessage).not.toHaveBeenCalled();
    stop();
  });

  it('tells its parent it is ready, once per allowed origin, never to "*"', () => {
    const { win, parent } = framed();
    announceDoorReady(win, { allowedOrigins: [PARENT, 'http://127.0.0.1:5333'], search: '?control=1' });

    expect(parent.postMessage).toHaveBeenCalledTimes(2);
    expect(parent.postMessage).toHaveBeenCalledWith({ v: PROTOCOL, ready: true }, PARENT);
    expect(parent.postMessage).toHaveBeenCalledWith({ v: PROTOCOL, ready: true }, 'http://127.0.0.1:5333');
    for (const call of parent.postMessage.mock.calls) expect(call[1]).not.toBe('*');
  });

  it('says nothing when the door is shut', () => {
    const { win, parent } = framed();
    announceDoorReady(win, { allowedOrigins: [PARENT], search: '?layers=cctv' });
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('tells its parent which tag he chose, by the pin\'s id alone, and nobody when the door is shut', () => {
    const { win, parent } = framed();
    announcePicked(win, { allowedOrigins: [PARENT], search: '?layers=cctv' }, 'his-list-2');
    expect(parent.postMessage).not.toHaveBeenCalled();
    announcePicked(win, { allowedOrigins: [PARENT], search: '?control=1' }, 'his-list-2');
    expect(parent.postMessage.mock.calls).toEqual([[{ v: PROTOCOL, picked: 'his-list-2' }, PARENT]]);
  });

  it('says nothing when it is not framed', () => {
    // Unframed, window.parent is the window itself: there is nobody to tell.
    const post = vi.spyOn(window, 'postMessage');
    announceDoorReady(window as unknown as Window, { allowedOrigins: [PARENT], search: '?control=1' });
    expect(post).not.toHaveBeenCalled();
  });
});

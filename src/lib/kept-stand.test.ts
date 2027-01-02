// @vitest-environment happy-dom
//
// What the door takes, what the store holds and what the next page begins with: through the door itself, on a window.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL, installControlDoor, type Command, type DoorContext } from './control-door';
import { KeptStand, beginsAt, withOrder, type Camera } from './kept-stand';

const APP = 'https://app.example.test', OPEN = '?control=1&look=white', KEPT = `${OPEN}&stand=kept`;
const WARSAW: Camera = { lng: -50, lat: 73, zoom: 2.4, bearing: 0, pitch: 0 };
const LINE: Command = { verb: 'draw_shape', kind: 'line', coords: [[-122.4, 37.6], [21, 52.2]], name: 'San Francisco to Warsaw' };
const pin = (pinId: string, label = pinId): Command => ({ verb: 'drop_pin', pinId, lat: 1, lng: 2, label });
const after = (...commands: Command[]): Command[] => commands.reduce<Command[]>(withOrder, []);

/** A store as a browser has one, with a clock beside it. */
function shelf() {
  const held = new Map<string, string>(), clock = { now: 1_000_000 };
  const store = { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k) };
  return { held, clock, store, page: (search: string) => new KeptStand(search, store, () => clock.now) };
}

afterEach(() => vi.restoreAllMocks());

describe('the next page of the globe begins where the last one stood', () => {
  it('with the line, the pins, the layers and the camera; any other page begins as ever', () => {
    const { page } = shelf(), first = page(OPEN); expect(first.began).toBeNull(); expect(beginsAt(first)).toBeNull();
    for (const command of [LINE, pin('a'), { verb: 'set_layers', on: ['flights'], off: [] } as Command]) first.taken(command); first.rests(WARSAW);
    const next = page(KEPT); expect(next.began!.orders).toEqual([LINE, pin('a'), { verb: 'set_layers', on: ['flights'], off: [] }]); expect(beginsAt(next)).toEqual({ center: [-50, 73], zoom: 2.4, bearing: 0, pitch: 0 });
    expect(page(OPEN).began).toBeNull();
  });
  it('the next one carries the orders out before anybody is heard, and keeps them for the one behind it', () => {
    const { page } = shelf(), first = page(OPEN); first.taken(LINE); first.taken(pin('a')); first.rests(WARSAW);
    const next = page(KEPT), did: Command[] = [], stop = installControlDoor(window as unknown as Window, { allowedOrigins: [APP], search: KEPT, readContext: () => ({ knownLayerIds: [], capabilities: {}, cameraIds: null, pinIds: new Set<string>() }) as unknown as DoorContext, apply: (command) => void did.push(command), first: next.began!.orders, taken: (command) => next.taken(command) });
    expect(did).toEqual([LINE, pin('a')]); next.alive(); expect(page(KEPT).began).toMatchObject({ orders: [LINE, pin('a')], camera: WARSAW }); stop();
  });
  it('an order that comes to it counts like the others, and one that is refused leaves nothing', async () => {
    const { page } = shelf(), one = page(OPEN), stop = installControlDoor(window as unknown as Window, { allowedOrigins: [APP], search: OPEN, readContext: () => ({ knownLayerIds: [], capabilities: {}, cameraIds: null, pinIds: new Set<string>() }) as unknown as DoorContext, apply: () => undefined, taken: (command) => one.taken(command) });
    const says = (word: object) => { const event = new MessageEvent('message', { data: { v: PROTOCOL, id: 'x', ...word }, origin: APP }); Object.defineProperty(event, 'source', { value: { postMessage: () => undefined } }); window.dispatchEvent(event); };
    says({ verb: 'drop_pin', pinId: 'a', lat: 1, lng: 2, label: 'a' }); says({ verb: 'drop_pin', pinId: 'b', lat: 999, lng: 2 }); await Promise.resolve(); await Promise.resolve();
    expect(page(KEPT).began!.orders).toEqual([pin('a')]); stop();
  });
  it('only of a moment ago, by the clock of a page that is still there', () => {
    const { page, clock, held } = shelf(), first = page(OPEN); first.taken(LINE); clock.now += 10 * 60_000; first.alive(); clock.now += 60_000; expect(page(KEPT).began!.orders).toEqual([LINE]);
    clock.now += 4 * 60_000; expect(page(KEPT).began).toBeNull(); expect(held.size).toBe(0);
  });
  it('a store that is full, shut, or holds something else breaks nothing', () => {
    const shut = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('no'); } }; const one = new KeptStand(KEPT, shut); expect(one.began).toBeNull(); expect(() => one.taken(LINE)).not.toThrow(); expect(() => new KeptStand(KEPT, null).taken(LINE)).not.toThrow();
    const { page, held } = shelf(); for (const junk of ['{', '7', 'null', '{"at":"now","orders":[]}', '{"at":1000000}']) { held.set('globe-stands', junk); expect(page(KEPT).began).toBeNull(); }
    held.set('globe-stands', JSON.stringify({ at: 1_000_000, orders: [LINE, null, 7, {}], camera: { lng: 1 } })); expect(page(KEPT).began).toEqual({ at: 1_000_000, orders: [LINE], camera: null });
  });
  it('lies in the store of this window, which is gone with it; on the disk there is nothing, and with the door shut nowhere', async () => {
    const pageOf = async (search: string) => { const disk = shelf(), win = shelf(); vi.resetModules(); const { keptStand } = await import('./kept-stand'); const one = keptStand({ location: { search }, localStorage: disk.store, sessionStorage: win.store, setInterval: () => 0, addEventListener: () => undefined } as unknown as Window); one.taken(LINE); one.rests(WARSAW); one.alive(); return { disk: disk.held, win: win.held }; };
    const open = await pageOf(OPEN); expect(open.disk.size).toBe(0); expect(JSON.parse(open.win.get('globe-stands')!)).toMatchObject({ orders: [LINE], camera: WARSAW });
    const shut = await pageOf('?look=white'); expect(shut.disk.size + shut.win.size).toBe(0);
  });
  it('the hologram\'s globe and the one of the Mac keep each its own', () => {
    const { page } = shelf(); page('?control=1&look=hologram').taken(pin('there')); page(OPEN).taken(pin('here'));
    expect(page('?control=1&look=hologram&stand=kept').began!.orders).toEqual([pin('there')]); expect(page(KEPT).began!.orders).toEqual([pin('here')]);
  });
});

describe('the orders that still count', () => {
  it('a clear lifts lines and pins and no layer; a pin sent again moves and takes its new words', () => {
    const on: Command = { verb: 'set_layers', on: ['flights'], off: [] };
    expect(after(LINE, pin('a'), on, { verb: 'clear_shapes' })).toEqual([on]); expect(after(pin('a', 'old'), pin('b'), pin('a', 'new'))).toEqual([pin('b'), pin('a', 'new')]);
  });
  it('of each layer, of each question and of the map what was said last', () => {
    expect(after({ verb: 'set_layers', on: ['flights', 'fires'], off: ['news'] }, { verb: 'set_layers', on: ['news'], off: ['flights'] })).toEqual([{ verb: 'set_layers', on: ['fires', 'news'], off: ['flights'] }]);
    const asks = (layer: string, topic: string): Command => ({ verb: 'set_layer_params', layer, params: { place: null, bbox: null, country: null, topic, since: null } }); expect(after(asks('news', 'a'), asks('quakes', 'b'), asks('news', 'c'))).toEqual([asks('quakes', 'b'), asks('news', 'c')]);
    expect(after({ verb: 'set_basemap', style: 'satellite' }, { verb: 'set_projection', projection: 'mercator', clearTerrain: false }, { verb: 'set_basemap', style: 'dark' })).toEqual([{ verb: 'set_projection', projection: 'mercator', clearTerrain: false }, { verb: 'set_basemap', style: 'dark' }]);
  });
  it('no flight, no picture, no popup and no look; and of many lines the newest', () => {
    expect(after({ verb: 'fly_to', lat: 1, lng: 2 }, { verb: 'picture' }, { verb: 'report_state' }, { verb: 'set_look', look: 'dark' })).toEqual([]);
    const lines = Array.from({ length: 20 }, (_, i): Command => ({ verb: 'draw_shape', kind: 'line', coords: [[i, 0], [i, 1]], name: String(i) })), kept = after(...lines); expect(kept).toHaveLength(12); expect(kept.at(-1)).toEqual(lines.at(-1)); expect(kept[0]).toEqual(lines[8]);
  });
});

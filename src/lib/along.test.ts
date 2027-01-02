// @vitest-environment happy-dom
//
// The pictures go out and his finger comes in through a window's own messages
// and a page's own elements, so these pins need a DOM. What is painted is read
// off the brush: a page without a screen has no picture that one could compare.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { CREDIT_MARK, SPEAKS, fitOf, fullOf, fullness, installAlong, packed, readAsk } from './along';

const APP = 'https://app.example.test';
const PAD = { wide: 1194, high: 834, every: 80, q: 0.62, most: 480_000 };
const CREDIT = '© CARTO, © OpenStreetMap contributors';

/** Every stroke of the brush, in its order, with the letters and the strength it had. */
let strokes: { what: string; args: unknown[]; font: string; alpha: number }[] = [];
/** How long each packed picture is, and how good it was asked to be. */
let weighs = (_q: number): number => 30_000;
const asked: number[] = [];
/** What one would see in the picture now. */
let shows = '';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  strokes = []; asked.length = 0; weighs = () => 30_000; shows = '';
  const held: Record<string, unknown> = { globalAlpha: 1, font: '', measureText: (t: string) => ({ width: t.length * 6 }), createLinearGradient: () => ({ addColorStop: () => undefined }) };
  const brush = new Proxy(held, {
    get: (on, key: string) => (key in on ? on[key] : (...args: unknown[]) => void strokes.push({ what: key, args, font: String(on.font), alpha: Number(on.globalAlpha) })),
    set: (on, key: string, v) => { on[key] = v; return true; },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => brush) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((then: (b: Blob) => void, _type: string, q: number) => { asked.push(q); then({ size: weighs(q) } as Blob); }) as never);
  // A reader that is done at once: what is in the picture is not what these pins are about.
  vi.stubGlobal('FileReader', class { result = ''; onload: (() => void) | null = null; readAsDataURL(b: Blob) { this.result = `data:image/jpeg;base64,${shows.padEnd(Math.ceil(b.size / 3) * 4, 'A')}`; this.onload?.(); } });
  // No page is laid out here, so each word gets a place.
  Range.prototype.getBoundingClientRect = () => ({ left: 100, top: 200, width: 60, height: 16 }) as DOMRect;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

const settle = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const pass = async (ms: number): Promise<void> => { for (let t = 0; t < ms; t += 10) { vi.advanceTimersByTime(10); await settle(); } };

/** The globe's page in its frame: the map with its canvas, the line that says whose map it is, and the app that holds it. */
function page({ search = '?control=1', zoom = 1.8 } = {}) {
  const at = (el: HTMLElement, left: number, top: number, width: number, height: number) => { el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect; };
  const main = document.createElement('main'), frame = document.createElement('div'), inner = document.createElement('div'), canvas = document.createElement('canvas'), credit = document.createElement('div');
  credit.setAttribute(CREDIT_MARK, ''); credit.textContent = CREDIT; credit.style.fontSize = '9px';
  inner.append(canvas); frame.append(inner); main.append(frame, credit); document.body.append(main);
  Object.defineProperty(frame, 'clientWidth', { value: 1180 }); Object.defineProperty(frame, 'clientHeight', { value: 933 }); at(frame, 0, 0, 1180, 933); at(inner, 0, 0, 1180, 933);
  const heard = new Map<string, Set<() => void>>();
  const tells = (name: string): void => { for (const then of [...(heard.get(name) ?? [])]) then(); };
  const draw = (): void => tells('render');
  const view = { zoom, center: { lng: 10, lat: 20 }, bearing: 0, pitch: 0 };
  const map = {
    on: (name: string, then: () => void) => void heard.set(name, (heard.get(name) ?? new Set()).add(then)), off: (name: string, then: () => void) => void heard.get(name)?.delete(then),
    triggerRepaint: vi.fn(() => void queueMicrotask(draw)), stop: vi.fn(), easeTo: vi.fn(),
    getContainer: () => frame, getCanvasContainer: () => inner, getCanvas: () => canvas,
    getZoom: () => view.zoom, getCenter: () => view.center, getBearing: () => view.bearing, getPitch: () => view.pitch, getProjection: () => ({ type: 'globe' }),
  };
  const app = { postMessage: vi.fn() };
  const stop = installAlong(window, map as unknown as MapLibreMap, { allowedOrigins: [APP], ground: () => '#0C0D11', search });
  const says = (word: Record<string, unknown>, { origin = APP, source = app as unknown } = {}): void => {
    const event = new MessageEvent('message', { data: { v: SPEAKS, ...word }, origin });
    Object.defineProperty(event, 'source', { value: source }); window.dispatchEvent(event);
  };
  const pictures = () => app.postMessage.mock.calls.filter(([word]) => word.mirrored !== undefined);
  return { main, inner, frame, canvas, credit, map, app, view, draw, says, stop, at, pictures, tells, hears: () => [...heard.values()].reduce((n, those) => n + those.size, 0) };
}

describe('the two locks', () => {
  it('without the flag in the address nobody is heard, and a stranger never is', async () => {
    for (const [search, origin] of [['?layers=cctv', APP], ['?control=1', 'https://app.example.test.evil.test']] as const) {
      const p = page({ search }); p.says({ id: 'a', mirror: PAD }, { origin }); p.says({ hand: 'down' }, { origin }); await settle();
      expect(p.app.postMessage).not.toHaveBeenCalled(); expect(p.hears()).toBe(0); expect(p.map.stop).not.toHaveBeenCalled(); p.stop();
    }
  });
  it('a word from this page itself, and the words of the other door, are none of its own', async () => {
    const p = page(); p.says({ id: 'a', mirror: PAD }, { source: window }); p.says({ v: 1, id: 'b', mirror: PAD }); p.says({ id: 'c', verb: 'fly_to', lat: 1, lng: 1 }); await settle();
    expect(p.app.postMessage).not.toHaveBeenCalled(); expect(p.hears()).toBe(0); p.stop();
  });
});

describe('the picture goes along', () => {
  it('one goes at once, as large as it was asked for, to the window and the origin that asked', async () => {
    const p = page(); p.says({ id: 'a', mirror: PAD }); await settle();
    expect(p.app.postMessage.mock.calls[0]).toEqual([{ v: 2, id: 'a', took: true, title: 'The picture goes along' }, APP]);
    expect(p.pictures()).toEqual([[{ v: 2, mirrored: expect.stringMatching(/^data:image\/jpeg;base64,/), n: 1, w: 1194, h: 834 }, APP]]); p.stop();
  });
  it('a globe that stands still sends no second one', async () => {
    const p = page(); p.says({ mirror: PAD }); await pass(3_000); expect(p.pictures()).toHaveLength(1); p.stop();
  });
  it('one that turns sends them no more often than they were asked for, and the last one is how it came to rest', async () => {
    const p = page(); p.says({ mirror: PAD }); await settle(); const before = p.pictures().length;
    for (let i = 0; i < 60; i += 1) { shows = `turned${i}`; p.draw(); await pass(10); } const turning = p.pictures().length - before;
    expect(turning).toBeGreaterThanOrEqual(6); expect(turning).toBeLessThanOrEqual(8);
    // It stood still right behind a picture that was left out: one more goes, and then none.
    shows = 'atRest'; p.draw(); await pass(2_000); expect(p.pictures().length - before - turning).toBe(1); expect(p.pictures().at(-1)![0].mirrored).toContain('atRest'); p.stop();
  });
  it('a tag that opens while the map stands still is seen over there, and once more when it has come to rest', async () => {
    const p = page(); p.says({ mirror: PAD }); await pass(1_500); const before = p.pictures().length;
    const tag = document.createElement('div'); tag.textContent = 'Hotel Milo'; shows = 'itOpens'; p.inner.append(tag); await pass(200); shows = 'itIsOpen'; await pass(2_000); expect(p.pictures().slice(before).map(([word]) => word.mirrored.slice(23, 31))).toEqual(['itOpensA', 'itIsOpen']); p.stop();
  });
  it('a drawing in which nothing is other is not sent again, and a new asking gets its picture all the same', async () => {
    const p = page(); p.says({ mirror: PAD }); await settle(); for (let i = 0; i < 10; i += 1) { p.draw(); await pass(100); } expect(p.pictures()).toHaveLength(1); p.says({ mirror: { ...PAD, wide: 800 } }); await settle(); expect(p.pictures()).toHaveLength(2); p.stop();
  });
  it('ends when it is told so, and when the page goes', async () => {
    const p = page(); p.says({ mirror: PAD }); await settle(); p.says({ id: 'z', mirror: null }); expect(p.app.postMessage.mock.lastCall).toEqual([{ v: 2, id: 'z', took: true, title: 'The picture stays here' }, APP]); expect(p.hears()).toBe(0);
    const n = p.pictures().length; shows = 'later'; p.draw(); await pass(1_000); expect(p.pictures()).toHaveLength(n); p.says({ mirror: PAD }); await settle(); p.stop(); expect(p.hears()).toBe(0);
  });
  it('a map that cannot be painted once is painted the next time, and its own drawing never breaks', async () => {
    const p = page(); vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementationOnce(() => { throw new Error('the screen went dark'); });
    p.says({ mirror: PAD }); await settle(); expect(p.pictures()).toHaveLength(0); await pass(100); expect(() => p.draw()).not.toThrow(); await settle(); expect(p.pictures()).toHaveLength(1); p.stop();
  });
});

describe('what stands in it', () => {
  it('whose map it is, whole, in letters one can read, and nothing is painted over it', async () => {
    const p = page(); p.says({ mirror: PAD }); await settle(); const last = strokes.at(-1)!;
    expect(last).toMatchObject({ what: 'fillText', args: [CREDIT, expect.any(Number), expect.any(Number)] }); expect(Number.parseFloat(/([\d.]+)px/.exec(last.font)![1]!)).toBeGreaterThanOrEqual(10); p.stop();
  });
  it('in a narrow picture it folds and loses no word', async () => {
    const p = page(); p.credit.textContent = `${CREDIT} · Esri World Imagery · OpenSky Network · NASA FIRMS`; p.says({ mirror: { ...PAD, wide: 320, high: 700 } }); await settle();
    const rows = new Map(strokes.slice(strokes.findLastIndex(({ what }) => what === 'drawImage')).filter(({ what }) => what === 'fillText').map(({ args }) => [args[2], args] as const)), from = [...rows.keys()].sort((a, b) => Number(a) - Number(b));
    expect(from.length).toBeGreaterThan(1); expect(from.map((y) => rows.get(y)![0]).join(' ')).toBe(p.credit.textContent);
    for (const [words, left, foot] of rows.values()) { expect(Number(left)).toBeGreaterThanOrEqual(0); expect(Number(left) + String(words).length * 6).toBeLessThanOrEqual(320); expect(Number(foot)).toBeLessThan(700); } p.stop();
  });
  it('the tags over the map, in their order, and nothing that is not seen on the page', async () => {
    const p = page(), tag = (words: string, style: string) => { const el = document.createElement('div'); el.setAttribute('style', style); el.textContent = words; p.at(el, 90, 190, 80, 30); p.inner.append(el); };
    tag('$240', 'z-index: 4'); tag('$189', 'z-index: 2'); tag('hidden', 'display: none'); tag('gone', 'opacity: 0'); p.says({ mirror: PAD }); await settle();
    expect(strokes.filter(({ what }) => what === 'fillText').map(({ args }) => args[0]).filter((t) => t !== CREDIT)).toEqual(['$189', '$240']); p.stop();
  });
  it('no picture of another server: with one in it no picture could be given away any more', async () => {
    const p = page(), put = (src: string) => { const img = document.createElement('img'); Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 10 }, currentSrc: { value: src } }); p.inner.append(img); return img; };
    const ours = put('data:image/png;base64,AAAA'), theirs = put('https://cam.example.test/a.jpg'); p.says({ mirror: PAD }); await settle();
    const drawn = strokes.filter(({ what }) => what === 'drawImage').map(({ args }) => args[0]); expect(drawn).toContain(p.canvas); expect(drawn).toContain(ours); expect(drawn).not.toContain(theirs); p.stop();
  });
});

describe('how large, how good, how the window lies in it', () => {
  it('each number within its bounds, and what is left out has its own', () => {
    expect(readAsk({})).toEqual(PAD); expect(readAsk(null)).toBeNull(); expect(readAsk('on')).toBeNull();
    expect(readAsk({ wide: 99_999, high: 1, every: 0, q: 7, most: 9e9 })).toEqual({ wide: 2560, high: 200, every: 33, q: 0.92, most: 480_000 }); expect(readAsk({ wide: Number.NaN, every: '5' })).toEqual(PAD);
  });
  it('no picture is longer than it may be, and one that fits nowhere is none', async () => {
    weighs = (q) => 900_000 * q; const made = await packed(document.createElement('canvas'), 0.62, 480_000); expect(made!.url.length).toBeLessThanOrEqual(480_000); expect(asked.length).toBeGreaterThan(1);
    weighs = () => 5_000_000; expect(await packed(document.createElement('canvas'), 0.62, 480_000)).toBeNull();
  });
  it('the sky round a globe, and nothing jumps between it and a street', () => {
    const here = { wide: 1180, high: 933 }, pad = { wide: 1194, high: 834 }, of = (zoom: number) => fullness({ zoom, lat: 20, ...here, round: true });
    expect(of(1.8)).toBe(0); expect(of(6)).toBe(1); expect(fullness({ zoom: 0, lat: 0, ...here, round: false })).toBe(1); for (let z = 0; z < 8; z += 0.05) { expect(of(z + 0.05)).toBeGreaterThanOrEqual(of(z)); expect(of(z + 0.05) - of(z)).toBeLessThan(0.15); }
    for (let z = 10; z < 12; z += 0.02) { const step = fullOf(1, z + 0.02, 10) - fullOf(1, z, 10); expect(step).toBeGreaterThanOrEqual(0); expect(step).toBeLessThan(0.05); } expect([fullOf(1, 10, 10), fullOf(1, 9, 10), fullOf(1, 11, 10), fullOf(0, 11, 10), fullOf(0.3, 11, 10)]).toEqual([0, 0, 1, 0, 0.3]);
    const whole = fitOf(here, pad, 0), fills = fitOf(here, pad, 1); expect([whole.x >= 0, whole.y >= 0, whole.k]).toEqual([true, true, 834 / 933]); expect([fills.x <= 0, fills.y <= 0, fills.k]).toEqual([true, true, 1194 / 1180]);
  });
});

describe('the whole view, and then his own', () => {
  /** How large the map was painted into the last picture, as a part of the page's own size. */
  const large = (p: ReturnType<typeof page>): number => { const at = strokes.findLastIndex(({ what, args }) => what === 'drawImage' && args[0] === p.canvas); return Number(strokes.slice(0, at).findLast(({ what }) => what === 'setTransform')!.args[0]); };
  const WHOLE = 834 / 933, FILLS = 1194 / 1180;
  it('what the app has framed stands whole over there with the same map soft beside it, and fills the glass as he comes nearer with his fingers', async () => {
    const p = page({ zoom: 13 }); p.says({ mirror: PAD }); await settle(); expect(large(p)).toBeCloseTo(WHOLE); expect(strokes.filter(({ what, args }) => what === 'drawImage' && args[0] === p.canvas)).toHaveLength(2);
    p.says({ hand: 'down' }); p.says({ hand: 'near', k: 2 }); p.view.zoom = 14; p.tells('moveend'); shows = 'nearer'; p.draw(); await pass(200); expect(large(p)).toBeCloseTo(FILLS);
    // The app frames the next thing: it is whole again.
    await pass(4_000); p.view.zoom = 14.5; p.tells('moveend'); strokes = []; shows = 'framed'; p.draw(); await pass(200); expect(large(p)).toBeCloseTo(WHOLE); p.stop();
  });
  it('round a globe there is its own ground, and no second globe behind it', async () => {
    const p = page(); p.says({ mirror: PAD }); await settle(); expect(strokes.filter(({ what, args }) => what === 'drawImage' && args[0] === p.canvas)).toHaveLength(1); expect(large(p)).toBeCloseTo(WHOLE); p.stop();
  });
});

describe('his finger comes back', () => {
  const mouse = (p: ReturnType<typeof page>) => { const did: [string, number, number, number, number][] = []; for (const t of ['mousedown', 'mousemove', 'mouseup'] as const) p.canvas.addEventListener(t, (e) => did.push([t, e.button, e.buttons, Math.round(e.clientX), Math.round(e.clientY)])); return did; };
  it('pulls the globe along under it: a tap moves nothing, and a pull as wide as the picture goes as wide on the page', () => {
    const p = page(), did = mouse(p); p.says({ mirror: PAD }); p.says({ hand: 'on' }); p.says({ hand: 'down' }); expect(p.map.stop).toHaveBeenCalled(); p.says({ hand: 'up' }); expect(did).toEqual([]);
    p.says({ hand: 'down' }); p.says({ hand: 'turn', x: 0.1, y: 0.05 }); p.says({ hand: 'turn', x: 0.2, y: 0.05 }); p.says({ hand: 'up' }); const k = 834 / 933, w = PAD.wide / k;
    expect(did).toEqual([['mousedown', 0, 1, 590, 467], ['mousemove', 0, 1, Math.round(590 + 0.1 * w), Math.round(466.5 + 0.05 * w)], ['mousemove', 0, 1, Math.round(590 + 0.2 * w), Math.round(466.5 + 0.05 * w)], ['mouseup', 0, 0, Math.round(590 + 0.2 * w), Math.round(466.5 + 0.05 * w)]]); p.stop();
  });
  it('two together tilt it, two that part bring it nearer, and a finger more without a word of it makes no jump', () => {
    const p = page(), did = mouse(p), wheel: number[] = []; p.canvas.addEventListener('wheel', (e) => wheel.push(e.deltaY));
    p.says({ hand: 'down' }); p.says({ hand: 'slide', x: 0, y: 0.1 }); expect(did.map(([t, b]) => [t, b])).toEqual([['mousedown', 2], ['mousemove', 2]]); p.says({ hand: 'turn', x: 0.9, y: 0.9 }); expect(did).toHaveLength(2);
    p.says({ hand: 'down' }); p.says({ hand: 'near', k: 1.1 }); expect(wheel.every((d) => d < 0 && Math.abs(d) < 4)).toBe(true); const d = wheel.reduce((a, b) => a + b, 0); expect(2 / (1 + Math.exp(d / 100))).toBeCloseTo(1.1);
    wheel.length = 0; p.says({ hand: 'near', k: 1 }); expect(wheel.every((e) => e > 0)).toBe(true); p.stop();
  });
  it('a tap is a click on what lies there on the page, and none beside the map or while no picture goes', () => {
    const p = page(), did = mouse(p), asked: [number, number][] = [], tag = document.createElement('button'), clicks: number[] = []; tag.addEventListener('click', (e) => clicks.push(e.detail)); let there: Element | null = tag;
    document.elementFromPoint = (x, y) => { asked.push([Math.round(x), Math.round(y)]); return there; };
    p.says({ hand: 'tap', x: 0.5, y: 0.5 }); expect(asked).toEqual([]); p.says({ mirror: PAD }); const k = 834 / 933, left = (1194 - 1180 * k) / 2;
    // The tag stands at 900, 300 on the page: so far from the left and from above in the picture.
    p.says({ id: 't', hand: 'tap', x: (left + 900 * k) / 1194, y: (300 * k) / 834 }); expect(asked).toEqual([[900, 300]]); expect(clicks).toEqual([1]); expect(p.app.postMessage.mock.lastCall![0]).toMatchObject({ id: 't', took: true });
    for (const [x, y] of [[0.01, 0.5], [0.99, 0.5], ['left', 0.5], [0.5, undefined], [0.5, 1.2]]) p.says({ hand: 'tap', x, y }); expect(asked).toHaveLength(1);
    there = null; p.says({ hand: 'tap', x: 0.5, y: 0.5 }); expect(did.map(([t]) => t)).toEqual(['mousedown', 'mouseup']); expect(clicks).toHaveLength(1); p.stop();
  });
  it('a tap follows no link: it would open a page on his Mac while he holds the iPad', () => {
    const p = page(), card = document.createElement('div'), pressed: string[] = []; card.innerHTML = '<a href="https://stay.example.test/1"><b>Book</b></a><a id="here">no address</a>'; card.addEventListener('click', (e) => { pressed.push((e.target as Element).tagName); e.preventDefault(); });
    p.says({ mirror: PAD }); for (const at of ['b', '#here']) { document.elementFromPoint = () => card.querySelector(at); p.says({ hand: 'tap', x: 0.5, y: 0.5 }); }
    expect(pressed).toEqual(['A']); p.stop();
  });
  it('a double tap goes back to the view of the moment in which he took it', () => {
    const p = page(); p.says({ id: 'h', hand: 'on' }); expect(p.app.postMessage.mock.lastCall).toEqual([{ v: 2, id: 'h', took: true, title: 'The globe', camera: 'free' }, APP]);
    p.view.zoom = 7; p.view.center = { lng: 99, lat: 9 }; p.says({ hand: 'home' }); expect(p.map.easeTo).toHaveBeenCalledWith({ center: { lng: 10, lat: 20 }, zoom: 1.8, bearing: 0, pitch: 0, duration: expect.any(Number) });
    p.says({ hand: 'off' }); p.map.easeTo.mockClear(); p.says({ hand: 'home' }); expect(p.map.easeTo).not.toHaveBeenCalled(); p.stop();
  });
  it('lets go by itself where the last word got lost, and when the page goes', async () => {
    const p = page(), did = mouse(p); p.says({ hand: 'down' }); p.says({ hand: 'turn', x: 0.1, y: 0 }); await pass(6_000); expect(did.at(-1)![0]).toBe('mouseup'); const n = did.length; p.stop(); expect(did).toHaveLength(n);
    const q = page(), his = mouse(q); q.says({ hand: 'down' }); q.says({ hand: 'turn', x: 0.1, y: 0 }); q.stop(); expect(his.at(-1)![0]).toBe('mouseup');
  });
});

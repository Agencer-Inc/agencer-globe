// @vitest-environment happy-dom
//
// PLACES TO CHOOSE FROM, AS TAGS ON THE MAP. He asked for hotels and wants to see
// each on the map with its price, and to click the one that he likes (fg, Dec 31
// 2026). MapLibre's map and marker are stand-ins: they hold the element in the
// page and say where a place is in the picture. The look, and the clicks of a
// real finger, were seen in a real browser with the real map.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import { PlaceTags, layTags, spoken, stepAside, upOfOpen, type Measured, type TaggedPin } from './place-tags';

const at = (x: number, y: number, over: Partial<Measured> = {}): Measured => ({ x, y, w: 80, h: 30, was: null, ...over });
type Box = [number, number, number, number];
const boxOf = ({ x, y, w, h }: Measured, { up, small }: { up: number; small: boolean }): Box => (small ? [x - 11, y - up - 22, x + 11, y - up] : [x - w / 2, y - up - h, x + w / 2, y - up]);
const meet = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

describe('how the tags stand', () => {
  it('each low over its place where nothing is in its way', () => {
    expect(layTags([at(100, 200), at(400, 210)])).toEqual([{ up: 16, small: false }, { up: 16, small: false }]);
  });

  it('none over another one, and none over the place of another one, as long as there is room', () => {
    const tags = [at(300, 420), at(330, 400), at(290, 380), at(350, 360), at(320, 330), at(60, 90), at(420, 395)];
    const boxes = layTags(tags).map((laid, i) => { expect(laid.small).toBe(false); return boxOf(tags[i], laid); });
    boxes.forEach((a, i) => boxes.forEach((b, k) => { if (i < k) expect(meet(a, b), `${i} over ${k}`).toBe(false); }));
    boxes.forEach((a, i) => tags.forEach((t, k) => { if (i !== k) expect(meet(a, [t.x, t.y, t.x + 0.1, t.y + 0.1]), `${i} on the place of ${k}`).toBe(false); }));
  });

  it('a place at the upper edge has its tag under it, for over it nobody could read it', () => {
    const [laid] = layTags([at(300, 30)]);
    expect(boxOf(at(300, 30), laid)).toEqual([260, 46, 340, 76]);
    // At the lower edge none hangs under its place, however many there are; in a higher picture one would.
    const low = Array.from({ length: 12 }, (_, i) => at(300 + i * 4, 480 - i * 2));
    const edges = (high?: number) => layTags(low, high).map((one, i) => boxOf(low[i], one)).map(([, top, , bottom]) => [top, bottom]);
    expect(edges(500).every(([top, bottom]) => top >= 8 && bottom <= 492)).toBe(true);
    expect(edges().some(([, bottom]) => bottom > 492)).toBe(true);
  });

  it('the first one has its way; one that finds no room is its number alone', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => at(300 + i, 300 + i));
    const laid = layTags(crowd);
    expect(laid[0]).toEqual({ up: 16, small: false });
    expect(laid.some((one) => one.small)).toBe(true);
    const full = laid.flatMap((one, i) => (one.small ? [] : [boxOf(crowd[i], one)]));
    full.forEach((a, i) => full.forEach((b, k) => { if (i < k) expect(meet(a, b)).toBe(false); }));
  });

  it('where one has to stay, the others make room for it', () => {
    const [open, other] = [at(300, 300, { h: 60, stays: 52 }), at(310, 290)];
    const [a, b] = layTags([open, other]);
    expect(a).toEqual({ up: 52, small: false });
    expect(meet(boxOf(open, a), boxOf(other, b))).toBe(false);
  });

  it('one that stands well does not jump for a dot of difference', () => {
    // Side by side with 6 dots of air between them: enough to stay, too little to come down to it.
    expect(layTags([at(100, 200), at(186, 200, { was: 16 })])[1]).toEqual({ up: 16, small: false });
    expect(layTags([at(100, 200), at(186, 200, { was: 52 })])[1]).toEqual({ up: 52, small: false });
  });

  it('steps aside at the left and the right edge, and its pole still ends at it', () => {
    expect([stepAside(20, 80, 1000), stepAside(990, 80, 1000), stepAside(500, 80, 1000)]).toEqual([26, -26, 0]);
  });

  it('the open one grows from where he clicked it, and stays in the picture', () => {
    const open = { h: 60, high: 500 };
    expect(upOfOpen({ ...open, y: 300, stood: { up: 52, h: 30 } })).toBe(52);
    // It hung under its place: its upper edge stays where it was.
    expect(upOfOpen({ ...open, y: 300, stood: { up: -46, h: 30 } })).toBe(-76);
    // At the top it comes down into the picture, at the bottom it comes up.
    expect(60 - upOfOpen({ ...open, y: 60, stood: { up: 16, h: 30 } }) - 60).toBe(8);
    expect(480 - upOfOpen({ ...open, y: 480, stood: { up: -46, h: 30 } })).toBe(492);
  });

  it('is called by its number, its name and its price, and the open one says what a click does', () => {
    const tag = { n: 2, name: 'Casa Lirio', price: '$165', note: null, page: true };
    expect([spoken(tag, false), spoken(tag, true), spoken({ ...tag, n: null, price: null, page: false }, true)]).toEqual(['2. Casa Lirio, $165', '2. Casa Lirio, $165, open its page', 'Casa Lirio']);
  });
});

describe('a tag that he can click', () => {
  const PINS: TaggedPin[] = [
    { id: 'his-list-1', lat: 34.41, lng: -119.69, label: '1. Casa Lirio', tag: { n: 1, name: 'Casa Lirio', price: '$165', note: '12 min, 3.1 miles', page: true } },
    { id: 'his-list-2', lat: 34.42, lng: -119.7, label: '2. The Gull Inn', tag: { n: 2, name: 'The Gull Inn', price: null, note: null, page: true } },
    { id: 'his-list-3', lat: 34.43, lng: -119.71, label: '3. Mesa Cottage', tag: { n: 3, name: 'Mesa Cottage', price: '$149', note: null, page: false } },
  ];
  let container: HTMLElement;
  let heard: Map<string, Set<() => void>>;
  let mapClicks: number;
  let picked: string[];
  let measured: number;
  let tags: PlaceTags;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.append(container);
    heard = new Map();
    mapClicks = 0;
    picked = [];
    measured = 0;
    const map = {
      getContainer: () => ({ clientWidth: 1000, clientHeight: 560 }),
      project: ([lng, lat]: [number, number]) => { measured += 1; return { x: (lng + 119.75) * 8000, y: 500 - (lat - 34.4) * 8000 }; },
      on: (what: string, fn: () => void) => { heard.set(what, (heard.get(what) ?? new Set()).add(fn)); },
      off: (what: string, fn: () => void) => { heard.get(what)?.delete(fn); },
    } as unknown as MapLibreMap;
    // The map hears a click on whatever lies in it, as MapLibre's does.
    container.addEventListener('click', () => { mapClicks += 1; for (const fn of heard.get('click') ?? []) fn(); });
    const marker = (el: HTMLElement) => ({ setLngLat() { return this; }, addTo() { container.append(el); return this; }, remove() { el.remove(); return this; } }) as unknown as Marker;
    tags = new PlaceTags(map, marker, (id) => picked.push(id));
    tags.show(PINS);
  });
  afterEach(() => { tags.remove(); container.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('.place-tag-box')];
  const words = (el: Element) => ['.place-tag-n', '.place-tag-short', '.place-tag-name', '.place-tag-under'].map((part) => el.querySelector(part)?.textContent);
  const open = () => [...container.querySelectorAll('.place-tag.is-open')].map((el) => el.querySelector('.place-tag-name')?.textContent);
  const press = (el: HTMLElement, from = [10, 10], to = from, detail = 1) => {
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: from[0], clientY: from[1] }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: to[0], clientY: to[1], detail }));
  };

  it('shows its number and its price, or its name where the price is not known', () => {
    expect(buttons().map((b) => words(b).slice(0, 2))).toEqual([['1', '$165'], ['2', 'The Gull Inn'], ['3', '$149']]);
    expect(open()).toEqual([]);
  });

  it('opens at the first click, and the second one on it is his choice', () => {
    press(buttons()[0]);
    expect([open(), picked]).toEqual([['Casa Lirio'], []]);
    expect(words(buttons()[0])[3]).toBe('$165  ·  12 min, 3.1 miles');
    press(buttons()[0]);
    expect(picked).toEqual(['his-list-1']);
  });

  it('the open one stays under his finger, also where it stands high; one behind the globe takes no room', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.parentElement?.classList.contains('is-open') ? 160 : 80; });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.parentElement?.classList.contains('is-open') ? 60 : 30; });
    const near = [PINS[0], { ...PINS[1], lat: 34.411, lng: -119.6895 }];
    const ups = () => [...container.querySelectorAll<HTMLElement>('.place-tag')].map((el) => parseFloat(el.style.getPropertyValue('--up')));
    tags.show([]);
    tags.show(near);
    const before = ups();
    // Two places side by side: one of the two tags stands over the other.
    const high = before[0] > before[1] ? 0 : 1;
    expect(before[high] - before[1 - high]).toBeGreaterThanOrEqual(30);
    press(buttons()[1 - high]);
    expect([ups()[1 - high], ups()[high] > before[high]]).toEqual([before[1 - high], true]);
    const then = ups()[high];
    press(buttons()[high]);
    expect(ups()[high]).toBe(then);
    container.click();
    // The one in front is behind the globe now: the other one comes down to its place.
    tags.show([]);
    tags.show(near);
    container.querySelectorAll('.place-tag')[1 - high].classList.add('maplibregl-marker-covered');
    for (const fn of heard.get('moveend') ?? []) fn();
    expect(ups()[high]).toBeLessThan(before[high]);
  });

  it('another one opens in its place; one without a page opens and chooses nothing, and the next click closes it', () => {
    press(buttons()[0]);
    press(buttons()[2]);
    expect([open(), picked]).toEqual([['Mesa Cottage'], []]);
    // The second half of a double click closes nothing that the first half has opened.
    press(buttons()[2], undefined, undefined, 2);
    expect(open()).toEqual(['Mesa Cottage']);
    press(buttons()[2]);
    expect([open(), picked]).toEqual([[], []]);
    // One with a page goes there by a double click too.
    press(buttons()[0]);
    press(buttons()[0], undefined, undefined, 2);
    expect(picked).toEqual(['his-list-1']);
  });

  it('a click on a tag is none on the map; a click on the map closes the open one', () => {
    press(buttons()[1]);
    expect([mapClicks, open()]).toEqual([0, ['The Gull Inn']]);
    container.click();
    expect([mapClicks, open(), picked]).toEqual([1, [], []]);
  });

  it('a finger that turned the map by a tag chose nothing', () => {
    press(buttons()[0], [10, 10], [60, 20]);
    expect(open()).toEqual([]);
  });

  it('a pin that is sent again has the new words, and stays open; the ones that are gone are gone', () => {
    press(buttons()[1]);
    tags.show([{ ...PINS[1], tag: { ...PINS[1].tag, price: '$179' } }]);
    expect([buttons().length, open(), words(buttons()[0])[3]]).toEqual([1, ['The Gull Inn'], '$179']);
    tags.show([]);
    expect(container.children.length).toBe(0);
    // And one that comes back later is not open.
    tags.show(PINS);
    expect(open()).toEqual([]);
  });

  it('the words come off a web page, and stand there as words', () => {
    tags.show([{ ...PINS[0], tag: { ...PINS[0].tag, name: '<img src=x onerror=alert(1)>', price: '<b>1</b>' } }]);
    expect(container.querySelectorAll('img, .place-tag-short b').length).toBe(0);
    expect(words(buttons()[0]).slice(1, 3)).toEqual(['<b>1</b>', '<img src=x onerror=alert(1)>']);
  });

  it('while the map moves they are laid anew, but not at each picture of it', () => {
    measured = 0;
    for (let i = 0; i < 10; i += 1) for (const fn of heard.get('move') ?? []) fn();
    expect(measured).toBe(0);
    vi.advanceTimersByTime(200);
    expect(measured).toBe(PINS.length);
  });

  it('leaves nothing behind it', () => {
    tags.remove();
    expect([container.children.length, [...heard.values()].map((fns) => fns.size)]).toEqual([0, [0, 0, 0, 0]]);
  });
});

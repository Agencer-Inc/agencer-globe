/**
 * THE PICTURE GOES ALONG, AND HIS FINGER COMES BACK.
 *
 * "Every surface that's on the canvas can go on iPad, as a mirror of the canvas"
 * (fg, Jan 1 2027). His iPad cannot open this page: it stands on his Mac, and
 * nothing else reaches it there. So the page gives away small pictures of itself,
 * one after the other, and the app that holds it in a frame carries them over;
 * and the app hands on what his finger does on them. The words are the ones of
 * the app's other map, letter for letter, so the app needs one road for both:
 *
 *   IN   { v: 2, id, mirror: { wide, high, every, q, most } }   it begins, or goes on so
 *        { v: 2, id, mirror: null }                             it ends
 *        { v: 2, hand: 'on' | 'down' | 'turn' | 'near' | 'slide' | 'up' | 'home' | 'off', x, y, k }
 *        { v: 2, hand: 'tap', x, y }                            there, as parts of the picture from its upper left corner
 *   OUT  { v: 2, id, took: true, title }
 *        { v: 2, mirrored: 'data:image/jpeg;base64,...', n, w, h }
 *
 * The door of this page (control-door.ts) speaks version 1 and hears nothing of
 * these: a message without a verb is none of its own. This one stands behind the
 * same two locks: the flag in the address, and the list of origins.
 *
 * WHAT THE APP HAS FRAMED IS SEEN WHOLE: a tag at the edge of this window is a
 * hotel that he would miss. The glass over there has another shape, so what is
 * left of it at two sides is sky round a globe, and round a street the same map
 * once more, soft. As he comes nearer with his fingers the map grows until it
 * fills the glass.
 *
 * A PICTURE IS TAKEN WHEN THE MAP HAS DRAWN, and only then, for its canvas is
 * empty a moment later (lib/map-picture.ts). A globe that stands still draws
 * nothing, so nothing is sent: the last picture is what stands there. What the
 * page lays over the map goes along, the tags with their prices first of all, and
 * the line that says whose map it is stands in every picture, whole.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import { isDoorOpen, isOriginAllowed } from './control-door';

/** The version of these words, as the app's other map speaks it. */
export const SPEAKS = 2;

/** So wide and high it is asked for, a picture every so many milliseconds, so good, and never longer than so many letters. */
export interface Ask { wide: number; high: number; every: number; q: number; most: number }

const within = (v: unknown, least: number, most: number, or: number): number =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(least, v)) : or);

/** What was asked for, each number within its bounds; null = it ends. The app's road refuses a message over 512 KB. */
export function readAsk(raw: unknown): Ask | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { wide, high, every, q, most } = raw as Record<string, unknown>;
  return {
    wide: Math.round(within(wide, 320, 2560, 1194)), high: Math.round(within(high, 200, 2560, 834)),
    every: within(every, 33, 2000, 80), q: within(q, 0.3, 0.92, 0.62), most: within(most, 4e4, 48e4, 48e4),
  };
}

/** How this window lies in a picture over there: so large, and its upper left corner so far from that one's. */
export interface Fit { k: number; x: number; y: number }

/** `full` 0: the whole window stands in the glass over there. 1: it fills the glass, and what is over at two of its sides is cut off. */
export function fitOf(here: { wide: number; high: number }, there: { wide: number; high: number }, full: number): Fit {
  const a = there.wide / here.wide;
  const b = there.high / here.high;
  const k = Math.min(a, b) + (Math.max(a, b) - Math.min(a, b)) * within(full, 0, 1, 1);
  return { k, x: (there.wide - here.wide * k) / 2, y: (there.high - here.high * k) / 2 };
}

/** The map's own tile, and how far away its camera stands: one and a half times as far as the window is high (its angle is 36.87 degrees). */
const TILE = 512;
const AWAY = 1.5;

/** 0: the whole sphere stands in the window with sky round it. 1: the earth fills the window to its corners. */
export function fullness({ zoom, lat, wide, high, round }: { zoom: number; lat: number; wide: number; high: number; round: boolean }): number {
  if (!round) return 1;
  const radius = (TILE * 2 ** zoom) / (2 * Math.PI) / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const away = AWAY * high;
  // Its edge as the camera sees it: the surface lies at that distance, the middle one radius behind it.
  const edge = (away * radius) / Math.sqrt(away * away + 2 * away * radius);
  const t = Math.min(1, Math.max(0, (edge / (Math.hypot(wide, high) / 2) - 0.75) / 0.4));
  return t * t * (3 - 2 * t);
}

/** So much nearer than the view that the app has framed he has to come until the map fills the glass. */
const NEARER = 0.8;

/** How much of the glass the map fills: none of what is left over while the view is the one that was framed, or while there is sky round the globe. */
export function fullOf(earth: number, zoom: number, framed: number): number {
  const t = Math.min(1, Math.max(0, (zoom - framed) / NEARER));
  return Math.min(earth, t * t * (3 - 2 * t));
}

const isSeen = (colour: string): boolean => colour !== '' && colour !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(colour);
/** A length of the computed style: its points, or the part of this much that it says. */
const long = (v: string, of: number): number => { const n = Number.parseFloat(v); return Number.isFinite(n) ? (v.endsWith('%') ? (n / 100) * of : n) : 0; };

type Box = { left: number; top: number; width: number; height: number };

function paintBox(x: CanvasRenderingContext2D, r: Box, s: CSSStyleDeclaration): void {
  const line = s.borderTopStyle === 'none' ? 0 : long(s.borderTopWidth, 0);
  const fills = isSeen(s.backgroundColor);
  const lines = line > 0 && isSeen(s.borderTopColor);
  if (!(r.width > 0 && r.height > 0) || (!fills && !lines)) return;
  x.beginPath();
  const round = Math.min(long(s.borderTopLeftRadius, r.width), r.width / 2, r.height / 2);
  if (typeof x.roundRect === 'function') x.roundRect(r.left, r.top, r.width, r.height, round);
  else x.rect(r.left, r.top, r.width, r.height);
  if (fills) {
    // What lifts a white tag off a white map: no shadow is copied, each thing that has one gets the same soft one.
    if (s.boxShadow !== '' && s.boxShadow !== 'none') { x.shadowColor = 'rgba(0, 0, 0, 0.32)'; x.shadowBlur = 6; x.shadowOffsetY = 1; }
    x.fillStyle = s.backgroundColor;
    x.fill();
    x.shadowColor = 'transparent'; x.shadowBlur = 0; x.shadowOffsetY = 0;
  }
  if (lines) { x.lineWidth = line; x.strokeStyle = s.borderTopColor; x.stroke(); }
}

const fontOf = (s: CSSStyleDeclaration, size: number): string => `${s.fontStyle} ${s.fontWeight} ${size}px ${s.fontFamily}`;

/** The words of one piece of text, each line of it where the browser has set it. Cut with a dot behind it where its box is too narrow for it, as on the page. */
function paintWords(x: CanvasRenderingContext2D, text: Text, el: HTMLElement, s: CSSStyleDeclaration): void {
  if (!text.data.trim()) return;
  const size = long(s.fontSize, 0);
  const range = el.ownerDocument.createRange();
  const lines: { t: string; left: number; mid: number }[] = [];
  for (const word of text.data.matchAll(/\S+\s*/g)) {
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].trimEnd().length);
    const at = range.getBoundingClientRect();
    if (!(at.width > 0)) continue;
    const mid = at.top + at.height / 2;
    const last = lines.at(-1);
    if (last !== undefined && Math.abs(last.mid - mid) < 2) last.t += word[0];
    else lines.push({ t: word[0], left: at.left, mid });
  }
  x.font = fontOf(s, size);
  x.fillStyle = s.color;
  const room = s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth ? el.clientWidth : Infinity;
  for (const { t, left, mid } of lines) {
    let words = t.trimEnd();
    if (x.measureText(words).width > room) {
      while (words.length > 1 && x.measureText(`${words}…`).width > room) words = words.slice(0, -1);
      words = `${words.trimEnd()}…`;
    }
    x.fillText(words, left, mid + size * 0.36);
  }
}

/** A picture that lies on another server's page would close the canvas for good: it cannot be given away after that. */
function isOurs(src: string): boolean {
  if (src.startsWith('data:') || src.startsWith('blob:')) return true;
  try { return new URL(src, window.location.href).origin === window.location.origin; } catch { return false; }
}

/** One thing that lies over the map, with all that is in it: its ground, its line, its pictures and its words, where they stand on the page. */
function paint(x: CanvasRenderingContext2D, el: Element): void {
  const s = getComputedStyle(el);
  const strong = Number.parseFloat(s.opacity);
  if (s.display === 'none' || s.visibility === 'hidden' || strong < 0.02) return;
  const before = x.globalAlpha;
  x.globalAlpha = before * (Number.isFinite(strong) ? strong : 1);
  const r = el.getBoundingClientRect();
  paintBox(x, r, s);
  const src = el instanceof HTMLImageElement ? (el.complete && el.naturalWidth > 0 ? el.currentSrc || el.src : '') : el instanceof HTMLVideoElement ? (el.readyState > 1 ? el.currentSrc : '') : '';
  if (src !== '' && isOurs(src)) x.drawImage(el as HTMLImageElement | HTMLVideoElement, r.left, r.top, r.width, r.height);
  for (const child of el.childNodes) {
    if (child.nodeType === 3) paintWords(x, child as Text, el as HTMLElement, s);
    else if (child.nodeType === 1) paint(x, child as Element);
  }
  // The foot of a tag's pole is drawn by its style alone.
  const foot = getComputedStyle(el, '::after');
  if (foot.content !== '' && foot.content !== 'none' && foot.content !== 'normal' && foot.position === 'absolute') {
    paintBox(x, { left: r.left + long(foot.left, r.width), top: r.top + long(foot.top, r.height), width: long(foot.width, r.width), height: long(foot.height, r.height) }, foot);
  }
  x.globalAlpha = before;
}

/** The same map once more behind the whole one, so large that it fills the glass, and soft: made tiny and large again, for not every browser can blur a canvas. The ground lies half over it, so that the eye stays on the map itself. */
const VEIL = 0.5;
function paintSoft(x: CanvasRenderingContext2D, small: HTMLCanvasElement, map: HTMLCanvasElement, ask: Ask, strong: number, ground: string): void {
  const s = small.getContext('2d', { alpha: false });
  if (s === null) return;
  const shape = ask.wide / ask.high;
  const [w, h] = [map.width, map.height];
  const [cw, ch] = w / h > shape ? [h * shape, h] : [w, w / shape];
  [small.width, small.height] = [48, Math.max(1, Math.round(48 / shape))];
  s.fillStyle = ground;
  s.fillRect(0, 0, small.width, small.height);
  s.imageSmoothingQuality = 'high';
  s.drawImage(map, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, small.width, small.height);
  x.globalAlpha = strong;
  x.drawImage(small, 0, 0, ask.wide, ask.high);
  x.globalAlpha = VEIL;
  x.fillStyle = ground;
  x.fillRect(0, 0, ask.wide, ask.high);
  x.globalAlpha = 1;
}

/** The light round a globe ends where this window ends: there it runs out into the ground, or one would see the window's edge over there. No wider than this, for the names at the rim of the globe stand close to it. */
const RUNS_OUT = 20;
function paintEdge(x: CanvasRenderingContext2D, ask: Ask, { x: left, y: top }: Fit, strong: number, ground: string): void {
  const isWide = left > 0;
  const over = isWide ? left : top;
  const whole = isWide ? ask.wide : ask.high;
  x.globalAlpha = strong;
  for (const [from, to] of [[over - 1, over + RUNS_OUT], [whole - over + 1, whole - over - RUNS_OUT]] as const) {
    const fades = isWide ? x.createLinearGradient(from, 0, to, 0) : x.createLinearGradient(0, from, 0, to);
    fades.addColorStop(0, ground);
    fades.addColorStop(1, `${ground}00`);
    x.fillStyle = fades;
    if (isWide) x.fillRect(Math.min(from, to), 0, RUNS_OUT + 1, ask.high);
    else x.fillRect(0, Math.min(from, to), ask.wide, RUNS_OUT + 1);
  }
  x.globalAlpha = 1;
}

/** The line that says whose map it is carries this mark (OsirisMap.tsx). */
export const CREDIT_MARK = 'data-credit-line';
/** So small its letters get over there, and no smaller. */
const LEAST_LETTERS = 10;

/** Whose map it is: in the lower right corner, whole, in letters that one can read, in as many lines as it needs. */
function paintCredit(x: CanvasRenderingContext2D, line: Element, k: number, there: { wide: number; high: number }, ground: string): void {
  const words = (line.textContent ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return;
  const s = getComputedStyle(line);
  const size = Math.max(LEAST_LETTERS, long(s.fontSize, 0) * k);
  x.font = fontOf(s, size);
  const rows = [''];
  for (const word of words) {
    const longer = rows.at(-1) === '' ? word : `${rows.at(-1)} ${word}`;
    if (rows.at(-1) !== '' && x.measureText(longer).width > there.wide - 20) rows.push(word);
    else rows[rows.length - 1] = longer;
  }
  x.fillStyle = s.color;
  // Over a street it has the colour of the ground round it, so that it is read there as well.
  x.shadowColor = ground; x.shadowBlur = 3;
  rows.reverse().forEach((row, i) => {
    const left = there.wide - 10 - x.measureText(row).width;
    const foot = there.high - 8 - i * size * 1.3;
    x.fillText(row, left, foot);
    x.fillText(row, left, foot);
  });
  x.shadowColor = 'transparent'; x.shadowBlur = 0;
}

/** All that lies over the map, from below to above: the tags and the popups of the map itself, then what the page has beside it. */
function overTheMap(map: MapLibreMap): Element[] {
  const frame = map.getContainer();
  const canvas = map.getCanvas();
  const inner = map.getCanvasContainer();
  const level = (el: Element): number => Number.parseInt(getComputedStyle(el).zIndex, 10) || 0;
  const sorted = (els: Iterable<Element>): Element[] => [...els].map((el, i) => ({ el, i, z: level(el) })).sort((a, b) => a.z - b.z || a.i - b.i).map(({ el }) => el);
  return [
    ...sorted([...inner.children].filter((el) => el !== canvas)),
    ...sorted([...frame.children].filter((el) => el !== inner)),
    ...sorted([...(frame.parentElement?.children ?? [])].filter((el) => el !== frame && !el.hasAttribute(CREDIT_MARK))),
  ];
}

const urlOf = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('the picture could not be read'));
  reader.readAsDataURL(blob);
});

/** Packed, and never longer than it may be: a busy picture is packed harder until it fits. null = it does not fit at all. */
export async function packed(canvas: Pick<HTMLCanvasElement, 'toBlob'>, q: number, most: number): Promise<{ url: string; q: number } | null> {
  let good = q;
  for (let i = 0; i < 6; i += 1) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', good));
    if (blob === null) return null;
    const letters = Math.ceil(blob.size / 3) * 4 + 23;
    if (letters <= most) return { url: await urlOf(blob), q: good };
    if (good <= 0.1) return null;
    good = Math.max(0.1, good * Math.min(0.85, most / letters));
  }
  return null;
}

/** Of the page's own time the pictures take a twelfth at the most: where they cost more, there are fewer. */
const PART_OF_THE_TIME = 12;
/** What moves on the page without the map (a tag that opens) has come to rest by then. */
const AT_REST_MS = 500;
/** So long after his last word the finger is off: the word that said so got lost (the iPad went to sleep). */
const LOST_MS = 4_000;
/** So long behind his last word the map may still run out from his pull: that is his movement too. */
const HIS_MS = 2_500;
/** The tap that brings back the view of the beginning goes there in so many milliseconds. */
const HOME_MS = 900;

type Point = readonly [x: number, y: number];
type Drag = 'pan' | 'tilt';

export interface AlongOptions {
  /** One word to the app. */
  readonly send: (word: Record<string, unknown>) => void;
  /** The colour behind the globe, as it stands on the page now. */
  readonly ground: () => string;
  readonly now?: () => number;
}

export class Along {
  private ask: Ask | null = null;
  private readonly canvas = document.createElement('canvas');
  private readonly now: () => number;
  private busy = false;
  private last = -Infinity;
  private cost = 0;
  private good = 0;
  private n = 0;
  private sent = '';
  private readonly small = document.createElement('canvas');
  /** How near the map stood when the app, or the mouse on this Mac, had moved it last. */
  private framed = 0;
  private later: ReturnType<typeof setTimeout> | null = null;
  private rest: ReturnType<typeof setTimeout> | null = null;
  private watch: MutationObserver | null = null;
  /** His finger: where it was last, as parts of the glass over there. */
  private at: { turn: Point | null; slide: Point | null; near: number | null; kind: '' | 'turn' | 'slide' } | null = null;
  private drag: Drag | null = null;
  private p: [number, number] = [0, 0];
  private heard = -Infinity;
  private asleep: ReturnType<typeof setInterval> | null = null;
  /** The view of the moment in which he took it. */
  private mark: { center: { lng: number; lat: number }; zoom: number; bearing: number; pitch: number } | null = null;

  constructor(private readonly map: MapLibreMap, private readonly opts: AlongOptions) {
    this.now = opts.now ?? (() => performance.now());
  }

  get on(): boolean { return this.ask !== null; }

  // ---- the pictures ----

  set(ask: Ask | null): void {
    const was = this.on;
    this.ask = ask;
    this.last = -Infinity;
    this.good = ask?.q ?? 0;
    this.sent = '';
    if (ask === null) { this.end(); return; }
    if (!was) {
      this.framed = this.map.getZoom();
      this.map.on('render', this.drawn);
      this.map.on('moveend', this.stands);
      const frame = this.map.getContainer();
      this.watch = new MutationObserver(this.moved);
      this.watch.observe(frame.parentElement ?? frame, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    }
    this.map.triggerRepaint();
  }

  private end(): void {
    this.map.off('render', this.drawn);
    this.map.off('moveend', this.stands);
    this.watch?.disconnect();
    this.watch = null;
    for (const t of [this.later, this.rest]) if (t !== null) clearTimeout(t);
    this.later = this.rest = null;
  }

  stop(): void {
    this.ask = null;
    this.end();
    this.take({ hand: 'off' });
  }

  /** The camera has arrived. Was it not his finger that moved it, this view is the one that is shown whole. */
  private readonly stands = (): void => {
    if (this.now() - this.heard > HIS_MS) this.framed = this.map.getZoom();
  };

  private get pause(): number { return Math.max((this.ask?.every ?? 0) - 6, this.cost * PART_OF_THE_TIME); }

  /** Something on the page moved and the map did not draw for it: one picture soon, and one when it has come to rest. */
  private readonly moved = (): void => {
    this.soon();
    if (this.rest !== null) clearTimeout(this.rest);
    this.rest = setTimeout(() => { this.rest = null; this.map.triggerRepaint(); }, AT_REST_MS);
  };

  /** One more drawing of the map as soon as the next picture may be taken: what came in between is in it. */
  private soon(): void {
    this.later ??= setTimeout(() => { this.later = null; if (this.ask !== null) this.map.triggerRepaint(); }, Math.max(16, this.last + this.pause - this.now()));
  }

  private readonly drawn = (): void => {
    const { ask } = this;
    if (ask === null) return;
    const t = this.now();
    if (this.busy || t - this.last < this.pause) { this.soon(); return; }
    this.last = t;
    try {
      this.paint(ask);
    } catch {
      return; // A thing that cannot be painted is no fault of the map: the next drawing tries again.
    }
    this.busy = true;
    const n = ++this.n;
    const done = packed(this.canvas, this.good, ask.most).then((picture) => {
      if (picture === null) { this.good = 0.1; return; }
      // It fitted so: the next one begins there, and gets better again where there is room.
      this.good = picture.url.length < 0.6 * ask.most ? Math.min(ask.q, picture.q * 1.05) : picture.q;
      // The very same picture once more (the map drew, and nothing in it is other) is not sent again.
      if (this.ask === null || picture.url === this.sent) return;
      this.sent = picture.url;
      this.opts.send({ mirrored: picture.url, n, w: this.canvas.width, h: this.canvas.height });
    }, () => undefined);
    const ms = this.now() - t;
    this.cost = this.cost === 0 ? ms : 0.8 * this.cost + 0.2 * ms;
    void done.then(() => { this.busy = false; });
  };

  /** How much of the window the earth fills now. */
  private get earth(): number {
    const { clientWidth: wide, clientHeight: high } = this.map.getContainer();
    return fullness({ zoom: this.map.getZoom(), lat: this.map.getCenter().lat, wide, high, round: this.map.getProjection?.()?.type === 'globe' });
  }

  /** How the window lies in the picture now. */
  private get fit(): Fit {
    const { clientWidth: wide, clientHeight: high } = this.map.getContainer();
    return fitOf({ wide, high }, this.ask ?? { wide, high }, fullOf(this.earth, this.map.getZoom(), this.framed));
  }

  private paint(ask: Ask): void {
    const { canvas, map } = this;
    const { clientWidth: wide, clientHeight: high } = map.getContainer();
    if (!(wide > 0 && high > 0)) throw new Error('the page has no size yet');
    if (canvas.width !== ask.wide || canvas.height !== ask.high) { canvas.width = ask.wide; canvas.height = ask.high; }
    const x = canvas.getContext('2d', { alpha: false });
    if (x === null) throw new Error('no canvas to paint on');
    const ground = this.opts.ground();
    const { fit, earth } = this;
    const { k, x: left, y: top } = fit;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.textBaseline = 'alphabetic';
    x.imageSmoothingQuality = 'high';
    x.fillStyle = ground;
    x.fillRect(0, 0, ask.wide, ask.high);
    if (earth > 0.01 && (left > 0.5 || top > 0.5)) paintSoft(x, this.small, map.getCanvas(), ask, earth, ground);
    const at = map.getContainer().getBoundingClientRect();
    x.setTransform(k, 0, 0, k, left - at.left * k, top - at.top * k);
    x.drawImage(map.getCanvas(), at.left, at.top, wide, high);
    if (earth < 0.99 && (left > 0.5 || top > 0.5)) {
      x.setTransform(1, 0, 0, 1, 0, 0);
      paintEdge(x, ask, fit, 1 - earth, ground);
      x.setTransform(k, 0, 0, k, left - at.left * k, top - at.top * k);
    }
    for (const el of overTheMap(map)) paint(x, el);
    x.setTransform(1, 0, 0, 1, 0, 0);
    const credit = map.getContainer().parentElement?.querySelector(`[${CREDIT_MARK}]`);
    if (credit) paintCredit(x, credit, k, ask, ground);
  }

  // ---- his finger ----

  /**
   * One finger pulls the globe along, two together turn it and tilt it, two that
   * part bring it nearer: each as the map's own mouse does it, so a pull that is
   * let go while it moves runs out softly here as well. Nothing moves at 'down':
   * that is the zero, and it comes again whenever the number of fingers changes.
   */
  take(word: { hand?: unknown; x?: unknown; y?: unknown; k?: unknown }): void {
    const { hand } = word;
    this.heard = this.now();
    if (hand === 'on') { this.let(); this.at = null; this.mark = this.view(); return; }
    if (hand === 'off') { this.let(); this.at = this.mark = null; return; }
    if (hand === 'up') { this.let(); this.at = null; return; }
    if (hand === 'down') { this.let(); this.map.stop(); this.mark ??= this.view(); this.at = { turn: [0, 0], slide: [0, 0], near: 1, kind: '' }; return; }
    if (hand === 'home') {
      this.let();
      this.at = null;
      if (this.mark !== null) this.map.easeTo({ ...this.mark, duration: HOME_MS });
      return;
    }
    if (hand === 'tap') { this.let(); this.at = null; this.tap(word.x, word.y); return; }
    if (hand !== 'turn' && hand !== 'slide' && hand !== 'near') return;
    this.mark ??= this.view();
    // The 'down' got lost: the first word is the zero.
    const at = (this.at ??= { turn: null, slide: null, near: null, kind: '' });
    if (hand === 'near') {
      const was = at.near;
      at.near = within(word.k, 0.02, 50, was ?? 1);
      if (was !== null) this.near(at.near / was);
      return;
    }
    const was = at[hand];
    const to: Point = [within(word.x, -5, 5, 0), within(word.y, -5, 5, 0)];
    const isOther = at.kind !== '' && at.kind !== hand;
    at[hand] = to;
    at.kind = hand;
    if (was === null) return;
    const [dx, dy] = [to[0] - was[0], to[1] - was[1]];
    // One finger became two without a new 'down': no jump.
    if ((isOther && Math.hypot(dx, dy) > 0.04) || (dx === 0 && dy === 0)) return;
    // His way is told as a part of the glass's width, and the place under his finger stays under it.
    const width = (this.ask?.wide ?? this.map.getContainer().clientWidth) / this.fit.k;
    this.pull(hand === 'turn' ? 'pan' : 'tilt', dx * width, dy * width);
  }

  /** What he touches over there is clicked here, as with the mouse: a hotel's tag opens, and the open one is his choice. Beside the map lies nothing. */
  private tap(x: unknown, y: unknown): void {
    if (this.ask === null || typeof x !== 'number' || typeof y !== 'number') return;
    const { k, x: left, y: top } = this.fit;
    const at = this.map.getContainer().getBoundingClientRect();
    const [clientX, clientY] = [at.left + (x * this.ask.wide - left) / k, at.top + (y * this.ask.high - top) / k];
    if (!(clientX >= at.left && clientX < at.right && clientY >= at.top && clientY < at.bottom)) return;
    const what = document.elementFromPoint(clientX, clientY) ?? this.map.getCanvas();
    // A link would open a page on his Mac, in front of whoever sits there, while he holds the iPad: none is followed.
    if (what.closest('a[href]') !== null) return;
    for (const type of ['mousedown', 'mouseup', 'click'] as const) what.dispatchEvent(new MouseEvent(type, { clientX, clientY, detail: 1, bubbles: true, cancelable: true }));
  }

  private view(): NonNullable<Along['mark']> {
    const { lng, lat } = this.map.getCenter();
    return { center: { lng, lat }, zoom: this.map.getZoom(), bearing: this.map.getBearing(), pitch: this.map.getPitch() };
  }

  private middle(): [number, number] {
    const r = this.map.getContainer().getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  private pull(how: Drag, dx: number, dy: number): void {
    const { clientWidth: wide, clientHeight: high } = this.map.getContainer();
    const [mx, my] = this.middle();
    // A long pull leaves the window: it takes hold again in the middle.
    const isOut = this.drag !== null && (Math.abs(this.p[0] + dx - mx) > 0.42 * wide || Math.abs(this.p[1] + dy - my) > 0.42 * high);
    if (this.drag !== how || isOut) {
      this.let();
      this.p = [mx, my];
      this.drag = how;
      window.addEventListener('mousemove', this.his, true);
      window.addEventListener('mousedown', this.his, true);
      this.asleep ??= setInterval(() => { if (this.now() - this.heard > LOST_MS) { this.let(); this.at = null; } }, 1_000);
      this.mouse('mousedown');
    }
    this.p = [this.p[0] + dx, this.p[1] + dy];
    this.mouse('mousemove');
  }

  private mouse(type: 'mousedown' | 'mousemove' | 'mouseup'): void {
    const isTilt = this.drag === 'tilt';
    this.map.getCanvas().dispatchEvent(new MouseEvent(type, {
      button: isTilt ? 2 : 0, buttons: type === 'mouseup' ? 0 : isTilt ? 2 : 1, clientX: this.p[0], clientY: this.p[1], bubbles: true, cancelable: true,
    }));
  }

  /** While the finger over there holds the globe a mouse that only passes here must not pull at it too; who presses the mouse here takes it back. */
  private readonly his = (e: MouseEvent): void => {
    if (!e.isTrusted) return;
    if (e.type === 'mousemove') e.stopImmediatePropagation();
    else { this.let(); this.at = null; }
  };

  private let(): void {
    if (this.asleep !== null) { clearInterval(this.asleep); this.asleep = null; }
    if (this.drag === null) return;
    this.mouse('mouseup');
    this.drag = null;
    window.removeEventListener('mousemove', this.his, true);
    window.removeEventListener('mousedown', this.his, true);
  }

  /** Nearer or farther by this ratio. The map makes 2 / (1 + e^(-d / 100)) out of d steps of its wheel within one picture, and takes steps under 4 as a finger's. */
  private near(ratio: number): void {
    if (!(ratio > 0) || Math.abs(Math.log(ratio)) < 1e-4) return;
    this.let();
    const [clientX, clientY] = this.middle();
    const most = Math.min(1.9, Math.max(ratio, 1 / ratio));
    const steps = -100 * Math.log(2 / most - 1) * (ratio > 1 ? -1 : 1);
    const count = Math.ceil(Math.abs(steps) / 3.5);
    for (let i = 0; i < count; i += 1) {
      this.map.getCanvas().dispatchEvent(new WheelEvent('wheel', { deltaY: steps / count, ctrlKey: true, clientX, clientY, bubbles: true, cancelable: true }));
    }
  }
}

/** The words of the app that holds this page, heard and answered. Returns what takes it all away again. */
export function installAlong(
  win: Window,
  map: MapLibreMap,
  opts: { readonly allowedOrigins: readonly string[]; readonly ground: () => string; readonly search?: string },
): () => void {
  if (!isDoorOpen(opts.search ?? win.location.search)) return () => { /* the door is shut: nothing was installed */ };
  /** Who asked last. The pictures go to that window and that origin, and nowhere else. */
  let to: { source: { postMessage?: (word: unknown, origin: string) => void }; origin: string } | null = null;
  const send = (word: Record<string, unknown>): void => {
    try { to?.source.postMessage?.({ v: SPEAKS, ...word }, to.origin); } catch { /* the app went away */ }
  };
  const along = new Along(map, { send, ground: opts.ground });
  const onMessage = (event: MessageEvent): void => {
    const word = event.data as Record<string, unknown> | null;
    if (typeof word !== 'object' || word === null || word.v !== SPEAKS || (word.mirror === undefined && word.hand === undefined)) return;
    if (event.source === null || event.source === win || !isOriginAllowed(event.origin, opts.allowedOrigins)) return;
    to = { source: event.source as Window, origin: event.origin };
    const answer = (more: Record<string, unknown>): void => { if (word.id !== undefined) send({ id: word.id, took: true, ...more }); };
    if (word.mirror !== undefined) {
      along.set(readAsk(word.mirror));
      answer({ title: along.on ? 'The picture goes along' : 'The picture stays here' });
      return;
    }
    along.take(word);
    answer({ title: 'The globe', camera: 'free' });
  };
  win.addEventListener('message', onMessage);
  return () => {
    win.removeEventListener('message', onMessage);
    along.stop();
  };
}

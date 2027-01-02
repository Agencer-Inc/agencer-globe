/**
 * PLACES TO CHOOSE FROM, AS TAGS ON THE MAP.
 *
 * A pin that comes with a tag (control-door.ts, drop_pin) stands as one over its
 * place: its number and its price, or its name where no price is known. The first
 * click opens it, with the name, the price and what else is known of it; a click
 * on the open one is his choice, and the page tells the app which pin it was. The
 * app keeps the page behind it: the globe is told only that there is one.
 *
 * No tag covers another. Each stands as low over its place as there is room for
 * it, the open one first, then the one nearest to him; one that finds no room
 * shows its number alone.
 */
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import type { DroppedPin, PlaceTag } from './control-door';

export type TaggedPin = DroppedPin & { tag: PlaceTag };
export const isTagged = (pin: DroppedPin): pin is TaggedPin => pin.tag !== undefined;

/**
 * One tag as it is measured: where its place is in the picture, how large it is,
 * and how far over its place it stood until now. `stays`: it stands so and not
 * otherwise, and the others make room for it.
 */
export type Measured = { x: number; y: number; w: number; h: number; was: number | null; stays?: number };

/** The shortest pole, and how much longer each next one is. */
const LOW = 16;
const STEP = 36;
/** So a tag may stand over its place, and under it where the picture ends above it or others stand there: the first that fits. */
const OVER_AND_UNDER = [0, 1, 2, -1, 3, -2, 4, 5] as const;
/** The air between two tags; a tag that stands in another way than before wants a little more of it, or it would jump to and fro. */
const AIR = 4;
const TO_MOVE = 5;
/** So near to the edge of the picture a tag comes, and its pole to the end of its tag. */
const EDGE = 8;
const POLE_IN = 14;
/** The place itself, as a part of the picture that another tag had better not stand on. */
const FOOT = 7;
/** A number alone is so large, and it stands on the place itself where that is free. */
const SMALL = 22;
const ON_ITS_PLACE = -SMALL / 2;

/** How far over its place the lower edge of a tag stands in each way; less than nothing = it hangs under it. */
const upOf = (way: number, h: number): number => (way >= 0 ? LOW + way * STEP : -(LOW + (-way - 1) * STEP) - h);

/** How far over its place a tag stands, and whether it is its number alone. */
export type Laid = { up: number; small: boolean };

/**
 * How each tag stands in a picture that is so high, the most important one
 * first. A tag covers no other tag, and as long as it can be helped no place of
 * another one either. One for which there is no room left is its number alone.
 */
export function layTags(tags: readonly Measured[], high = Infinity): Laid[] {
  type Box = readonly [left: number, top: number, right: number, bottom: number];
  const meet = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const feet = tags.map(({ x, y }): Box => [x - FOOT, y - FOOT, x + FOOT, y + FOOT]);
  const taken: Box[] = [];
  return tags.map(({ x, y, w, h, was, stays }, i) => {
    const boxAt = (up: number, wide = w, tall = h, air = 0): Box => [x - wide / 2 - air, y - up - tall - air, x + wide / 2 + air, y - up + air];
    const isFree = (box: Box) => !taken.some((other) => meet(box, other));
    const takes = (up: number, small: boolean): Laid => {
      taken.push(small ? boxAt(up, SMALL, SMALL) : boxAt(up));
      return { up, small };
    };
    if (stays !== undefined) return takes(stays, false);
    // A tag over the picture's edge is read by nobody; where the place itself lies outside there is nothing to read.
    const isCut = (up: number, tall: number) => y > EDGE && y < high - EDGE && (y - up - tall < EDGE || y - up > high - EDGE);
    for (const onFeet of [false, true]) {
      for (const way of OVER_AND_UNDER) {
        const up = upOf(way, h);
        if (isCut(up, h)) continue;
        const box = boxAt(up, w, h, was === null || up === was ? AIR : AIR + TO_MOVE);
        if (isFree(box) && (onFeet || !feet.some((foot, k) => k !== i && meet(box, foot)))) return takes(up, false);
      }
    }
    return takes([ON_ITS_PLACE, ...OVER_AND_UNDER.map((way) => upOf(way, SMALL))].find((up) => !isCut(up, SMALL) && isFree(boxAt(up, SMALL, SMALL))) ?? ON_ITS_PLACE, true);
  });
}

/**
 * How far over its place the open one stands: where he clicked it, so that his
 * next click is on it too. It grows from the edge that its pole ends at, and
 * comes back into the picture where it would reach out of it.
 */
export function upOfOpen({ y, h, stood, high }: { y: number; h: number; stood: { up: number; h: number }; high: number }): number {
  const up = stood.up >= ON_ITS_PLACE ? stood.up : stood.up + stood.h - h;
  if (y < EDGE || y > high - EDGE) return up;
  return Math.max(Math.min(up, y - h - EDGE), y - high + EDGE);
}

/** How far a tag steps aside so that the picture's edge does not cut it, while its pole still ends at it. */
export function stepAside(x: number, w: number, wide: number): number {
  const most = Math.max(0, w / 2 - POLE_IN);
  const want = x - w / 2 < EDGE ? EDGE - (x - w / 2) : x + w / 2 > wide - EDGE ? wide - EDGE - (x + w / 2) : 0;
  return Math.max(-most, Math.min(most, want));
}

/** The words of an open tag under its name. */
export const underName = ({ price, note }: PlaceTag): string => [price, note].filter((part) => part !== null).join('  ·  ');

/** What a tag is called for somebody who hears the page. */
export function spoken({ n, name, price, page }: PlaceTag, open: boolean): string {
  const what = [`${n === null ? '' : `${n}. `}${name}`, ...(price === null ? [] : [price])].join(', ');
  return open && page ? `${what}, open its page` : what;
}

type Held = {
  pin: TaggedPin;
  /** The pole with its foot, and the tag itself. Two of them, so that no pole runs over the words of another tag. */
  markers: readonly [pole: Marker, tag: Marker];
  pole: HTMLElement;
  el: HTMLElement;
  box: HTMLButtonElement;
  says: { n: HTMLElement; short: HTMLElement; name: HTMLElement; under: HTMLElement; go: HTMLElement };
  size: { w: number; h: number };
  laid: Laid;
  /** How it stood when he clicked it. */
  stood: { up: number; h: number };
};

/** While the map moves the tags are laid anew no more often than this. */
const LAY_EVERY_MS = 120;
/** A finger that went further than this between down and up has turned the map, and chose nothing. */
const A_DRAG = 5;

export class PlaceTags {
  private readonly held = new Map<string, Held>();
  private open: string | null = null;
  private later: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly makeMarker: (element: HTMLElement) => Marker,
    private readonly onPicked: (id: string) => void,
  ) {
    map.on('move', this.soon);
    map.on('moveend', this.lay);
    map.on('resize', this.lay);
    map.on('click', this.close);
  }

  /** These stand there now, and no others. */
  show(pins: readonly TaggedPin[]): void {
    const ids = new Set(pins.map((pin) => pin.id));
    for (const [id, one] of this.held) {
      if (ids.has(id)) continue;
      this.takeOff(one);
      this.held.delete(id);
      if (this.open === id) this.open = null;
    }
    let fresh = 0;
    for (const pin of pins) {
      const was = this.held.get(pin.id);
      if (was === undefined) this.held.set(pin.id, this.build(pin, fresh++));
      else {
        was.pin = pin;
        for (const marker of was.markers) marker.setLngLat([pin.lng, pin.lat]);
      }
      this.dress(this.held.get(pin.id)!);
    }
    this.lay();
  }

  remove(): void {
    if (this.later !== null) clearTimeout(this.later);
    this.map.off('move', this.soon);
    this.map.off('moveend', this.lay);
    this.map.off('resize', this.lay);
    this.map.off('click', this.close);
    for (const one of this.held.values()) this.takeOff(one);
    this.held.clear();
  }

  private takeOff(one: Held): void {
    for (const marker of one.markers) marker.remove();
  }

  private build(pin: TaggedPin, turn: number): Held {
    const part = (tag: string, name: string, into: HTMLElement): HTMLElement => {
      const el = document.createElement(tag);
      el.className = name;
      into.append(el);
      return el;
    };
    const shell = (name: string): HTMLElement => {
      const el = document.createElement('div');
      el.className = name;
      // One after the other, so that he sees them come.
      el.style.setProperty('--turn', String(Math.min(turn, 12)));
      return el;
    };
    const pole = shell('place-tag-pole');
    const el = shell('place-tag');
    part('i', '', pole);
    const box = part('button', 'place-tag-box', el) as HTMLButtonElement;
    box.type = 'button';
    const says = {
      n: part('span', 'place-tag-n', box),
      short: part('span', 'place-tag-short', box),
      name: part('b', 'place-tag-name', box),
      under: part('small', 'place-tag-under', box),
      go: part('i', 'place-tag-go', box),
    };
    says.go.textContent = '↗';
    says.go.setAttribute('aria-hidden', 'true');
    const at = (element: HTMLElement) => this.makeMarker(element).setLngLat([pin.lng, pin.lat]).addTo(this.map);
    const one: Held = { pin, pole, el, box, says, size: { w: 0, h: 0 }, laid: { up: LOW, small: true }, stood: { up: LOW, h: 0 }, markers: [at(pole), at(el)] };
    let down: { x: number; y: number } | null = null;
    box.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    box.addEventListener('click', (e) => {
      // What he does with a tag is no click on the map under it.
      e.stopPropagation();
      const turned = down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > A_DRAG;
      down = null;
      if (!turned) this.press(one, e.detail > 1);
    });
    box.addEventListener('dblclick', (e) => e.stopPropagation());
    return one;
  }

  /** `twice`: the second half of one double click. It goes to the page, and it does not close what its first half has just opened. */
  private press(one: Held, twice: boolean): void {
    if (this.open === one.pin.id) {
      if (one.pin.tag.page) this.onPicked(one.pin.id);
      else if (!twice) this.close();
      return;
    }
    const before = this.open === null ? undefined : this.held.get(this.open);
    this.open = one.pin.id;
    one.stood = { up: one.laid.up, h: one.laid.small ? SMALL : one.size.h };
    if (before !== undefined) this.dress(before);
    this.dress(one);
    this.lay();
  }

  private readonly close = (): void => {
    const one = this.open === null ? undefined : this.held.get(this.open);
    this.open = null;
    if (one === undefined) return;
    this.dress(one);
    this.lay();
  };

  /** Its words, and how large it is with them. They come off web pages, so each is set as text. */
  private dress(one: Held): void {
    const { tag, id } = one.pin;
    const open = this.open === id;
    one.says.n.textContent = tag.n === null ? '' : String(tag.n);
    one.says.short.textContent = tag.price ?? tag.name;
    one.says.name.textContent = tag.name;
    one.says.under.textContent = underName(tag);
    one.says.go.hidden = !tag.page;
    one.box.setAttribute('aria-label', spoken(tag, open));
    one.box.setAttribute('aria-expanded', String(open));
    for (const part of [one.el, one.pole]) part.classList.toggle('is-open', open);
    one.el.classList.remove('is-small');
    one.size = { w: one.box.offsetWidth, h: one.box.offsetHeight };
  }

  private readonly soon = (): void => {
    this.later ??= setTimeout(() => { this.later = null; this.lay(); }, LAY_EVERY_MS);
  };

  private readonly lay = (): void => {
    const { clientWidth: wide, clientHeight: high } = this.map.getContainer();
    const seen = [...this.held.values()]
      .filter((one) => !one.el.classList.contains('maplibregl-marker-covered'))
      .map((one) => ({ one, at: this.map.project([one.pin.lng, one.pin.lat]), open: one.pin.id === this.open }))
      .sort((a, b) => Number(b.open) - Number(a.open) || b.at.y - a.at.y);
    const laid = layTags(seen.map(({ one, at, open }) => ({
      x: at.x + stepAside(at.x, one.size.w, wide), y: at.y, ...one.size, was: one.laid.small ? null : one.laid.up,
      ...(open ? { stays: upOfOpen({ y: at.y, h: one.size.h, stood: one.stood, high }) } : {}),
    })), high);
    seen.forEach(({ one, at, open }, i) => {
      const { up, small } = (one.laid = laid[i]!);
      one.el.classList.toggle('is-small', small);
      one.el.style.setProperty('--up', `${up}px`);
      one.el.style.setProperty('--aside', `${small ? 0 : stepAside(at.x, one.size.w, wide)}px`);
      one.el.style.zIndex = open ? '4' : small ? '3' : '2';
      one.pole.classList.toggle('is-under', up < 0);
      one.pole.style.setProperty('--long', `${Math.max(0, up >= 0 ? up : -up - (small ? SMALL : one.size.h))}px`);
      one.pole.style.zIndex = '1';
    });
  };
}

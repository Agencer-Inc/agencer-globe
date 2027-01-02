/**
 * HOW THE GLOBE STANDS, KEPT FOR THE NEXT PAGE OF IT.
 *
 * His iPad shows the globe as pictures of a page on his Mac (lib/along.ts). He
 * closes the globe on his Mac, and the app lets another page of it draw on, out of
 * sight: that page began at its first view, so his line or his hotels were gone
 * from the iPad in his hand (Jan 1 2027). Everything that stands on a page in the
 * app came there by the orders of the door, so those orders are kept, each that
 * still counts, and where the camera stood. A page whose address says `stand=kept`
 * begins there; any other begins as ever.
 *
 * The look is not kept: the address of the next page brings the one of that moment.
 *
 * They lie in the store of this window (sessionStorage), which both pages share and
 * which is gone with it: a line may begin at his own door, and nothing of it stays on
 * the disk.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';
import { isDoorOpen, type Command } from './control-door';

export const STAND_FLAG = 'stand';

export interface Camera { lng: number; lat: number; zoom: number; bearing: number; pitch: number }
export interface Stand { at: number; orders: Command[]; camera: Camera | null }

/** A page that has said nothing for so long is no page of a moment ago. */
const A_MOMENT_MS = 3 * 60_000;
/** So often a page that only stands there says that it does. */
const ALIVE_MS = 20_000;
/** So many lines and areas are kept, the newest ones: nobody reads more of them in one picture. */
const MOST_SHAPES = 12;

/** The orders that still count once this one has been carried out. */
export function withOrder(orders: readonly Command[], command: Command): Command[] {
  switch (command.verb) {
    case 'clear_shapes':
      return orders.filter(({ verb }) => verb !== 'draw_shape' && verb !== 'drop_pin');
    case 'draw_shape': {
      const shapes = orders.filter(({ verb }) => verb === 'draw_shape').slice(1 - MOST_SHAPES);
      return [...orders.filter((order) => order.verb !== 'draw_shape' || shapes.includes(order)), command];
    }
    case 'drop_pin':
      return [...orders.filter((order) => order.verb !== 'drop_pin' || order.pinId !== command.pinId), command];
    case 'set_layer_params':
      return [...orders.filter((order) => order.verb !== 'set_layer_params' || order.layer !== command.layer), command];
    case 'set_layers': {
      // One order for all of them: what was said last of each layer.
      const before = orders.find((order) => order.verb === 'set_layers');
      const said = new Set([...command.on, ...command.off]);
      const rest = (ids: readonly string[] = []): string[] => ids.filter((id) => !said.has(id));
      return [...orders.filter((order) => order !== before), { verb: 'set_layers', on: [...rest(before?.on), ...command.on], off: [...rest(before?.off), ...command.off] }];
    }
    case 'set_basemap':
    case 'set_projection':
      return [...orders.filter(({ verb }) => verb !== command.verb), command];
    default:
      // The camera is kept as it stands; a picture, a report and a popup leave nothing behind.
      return [...orders];
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export class KeptStand {
  /** Where this page begins: how the one before it stood, or null. */
  readonly began: Stand | null;
  private orders: Command[] = [];
  private stood: Camera | null = null;
  private readonly box: string;

  /** `store` null: nothing is kept, for the door is shut or this browser gives no store. */
  constructor(search: string, private readonly store: Store | null, private readonly now: () => number = () => Date.now()) {
    const address = new URLSearchParams(search);
    this.box = address.get('look') === 'hologram' ? 'globe-stands-hologram' : 'globe-stands';
    this.began = address.get(STAND_FLAG) === 'kept' ? this.read() : null;
    if (this.began !== null) this.stood = this.began.camera;
  }

  private read(): Stand | null {
    try {
      const raw = JSON.parse(this.store?.getItem(this.box) ?? 'null') as Partial<Stand> | null;
      if (raw === null || !isNumber(raw.at) || !Array.isArray(raw.orders)) return null;
      const age = this.now() - raw.at;
      if (age > A_MOMENT_MS || age < -A_MOMENT_MS) { this.store?.removeItem(this.box); return null; }
      const c = raw.camera;
      const camera = c != null && [c.lng, c.lat, c.zoom, c.bearing, c.pitch].every(isNumber) ? { lng: c.lng, lat: c.lat, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch } : null;
      return { at: raw.at, orders: raw.orders.filter((order) => typeof order?.verb === 'string'), camera };
    } catch { return null; }
  }

  private write(): void {
    try { this.store?.setItem(this.box, JSON.stringify({ at: this.now(), orders: this.orders, camera: this.stood } satisfies Stand)); } catch { /* the store is full or shut: the next page begins at its first view */ }
  }

  /** The door has carried this out. */
  taken(command: Command): void {
    this.orders = withOrder(this.orders, command);
    this.write();
  }

  /** The camera has come to rest there. */
  rests(camera: Camera): void {
    this.stood = camera;
    this.write();
  }

  /** This page is still here. */
  alive(): void { this.write(); }
}

let ofThisPage: KeptStand | null = null;

/** The one of this page. */
export function keptStand(win: Window = window): KeptStand {
  if (ofThisPage === null) {
    const search = win.location.search;
    let store: Storage | null = null;
    try { store = isDoorOpen(search) ? win.sessionStorage : null; } catch { /* a browser that gives a framed page no store */ }
    const stand = new KeptStand(search, store);
    ofThisPage = stand;
    if (store !== null) {
      win.setInterval(() => stand.alive(), ALIVE_MS);
      win.addEventListener('pagehide', () => stand.alive());
    }
  }
  return ofThisPage;
}

/** Where the camera stands now. */
export function cameraOf(map: Pick<MapLibreMap, 'getCenter' | 'getZoom' | 'getBearing' | 'getPitch'>): Camera {
  const { lng, lat } = map.getCenter();
  return { lng, lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
}

/** Where the map of this page goes as soon as it is there, in the map's own words; null where no page before it is kept. */
export function beginsAt({ began }: Pick<KeptStand, 'began'> = keptStand()): { center: [number, number]; zoom: number; bearing: number; pitch: number } | null {
  const camera = began?.camera;
  return camera == null ? null : { center: [camera.lng, camera.lat], zoom: camera.zoom, bearing: camera.bearing, pitch: camera.pitch };
}

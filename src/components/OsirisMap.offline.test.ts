// @vitest-environment happy-dom
//
// THE GLOBE IS READY WITH THE NETWORK REFUSED (Row 317-3565; fg's ruling of
// Dec 21: a base map built into the pack, no internet).
//
// The real OsirisMap and the real control door, with the network refused for
// every host off this Mac. MapLibre itself needs WebGL2, which happy-dom does
// not have, so it is replaced by a MODEL of its own load and idle rules (below,
// each rule cited to MapLibre 6.7.0's dist). The model asks for every address
// through fetch, the way MapLibre does, so the refusal reaches it. The model is
// a verifier, so it proves itself first, one known-right and one known-wrong
// case per rule (Law 31).
//
// The built-in map's files are served from the made-up pack in
// tools/basemap-made-up/pack, which is what tools/prepare-basemap.mjs writes
// from the made-up map beside it (prepare-basemap.test.ts holds that).
//
// No assertion reads the clock. Timers are faked and never advanced unless a
// case says so, so an animated camera move simply never ends.

import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { featureFilter } from '@maplibre/maplibre-gl-style-spec';
import { DEFAULT_ACTIVE_LAYERS } from '@/lib/layers-catalog';
import { paintIds } from '@/lib/layer-paint';
import { PROTOCOL, announceDoorReady, installControlDoor, type Answer, type Command } from '@/lib/control-door';
import { wearing } from '@/lib/look';

// Style JSON and MapLibre's options are loosely shaped; the model reads them as MapLibre does, unchecked.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Spec = Record<string, any>;

const model = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type S = Record<string, any>;
  type Listener = (e: S) => void;
  const ON_MAC = new Set(['127.0.0.1', 'localhost']);
  /** MapLibre's default font stack, for a label that names none (maplibre-gl-dev.mjs:1463). */
  const DEFAULT_STACK = 'Open Sans Regular,Arial Unicode MS Regular';
  /** A layer is drawn, so its source is asked for, only inside its zoom range and
   *  not hidden (maplibre-gl-shared-dev.mjs:14088-14092; an unused source asks for
   *  nothing and counts as loaded, maplibre-gl-dev.mjs:5988-5991). */
  const shown = (l: S, z: number) =>
    !(typeof l.minzoom === 'number' && z < l.minzoom) &&
    !(typeof l.maxzoom === 'number' && z >= l.maxzoom) &&
    l.layout?.visibility !== 'none';
  /** The web-mercator tile square [x, y] at zoom z that holds a point. */
  const squareAt = ([lng, lat]: [number, number], z: number): [number, number] => {
    const n = 2 ** z;
    const clamp = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v)));
    const r = (lat * Math.PI) / 180;
    return [clamp(((lng + 180) / 360) * n), clamp(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)];
  };
  /** A stand-in for what the load rule does not touch (Popup, Marker, the
   *  map's input handlers): every member is callable and returns itself. */
  const chain = () => {
    const p: unknown = new Proxy(function () {}, { get: () => p, apply: () => p, construct: () => p as object });
    return p;
  };

  class ModelMap {
    static all: ModelMap[] = [];
    /** Every address this map asked for, in order, after transformRequest. */
    asks: string[] = [];
    /** Camera calls in order. */
    camera: Array<[string, S]> = [];
    /** What MapLibre would fire as an `error` event. */
    errors: string[] = [];
    /** Methods the page called that the model does not know. */
    unknown = new Set<string>();
    style: S | null = null;
    sources: Record<string, S> = {};
    /** Per tiled source, the squares `z/x/y` whose tile landed with data. */
    landed: Record<string, Set<string>> = {};
    layers: S[] = [];
    zoom: number;
    pitch: number;
    bearing = 0;
    center: { lng: number; lat: number };
    projection: S | undefined = undefined;
    /** The map's input handlers: the page only turns them on and off. */
    doubleClickZoom = chain();
    dragPan = chain();
    dragRotate = chain();
    scrollZoom = chain();
    boxZoom = chain();
    keyboard = chain();
    touchZoomRotate = chain();
    touchPitch = chain();
    private listeners = new Map<string, Set<Listener>>();
    private pending = 0;
    private moving = 0;
    private loadFired = false;
    private checkQueued = false;
    private sourceHandles = new Map<string, S>();
    private canvas: unknown = null;

    constructor(private opts: S) {
      this.zoom = opts.zoom ?? 0;
      this.pitch = opts.pitch ?? 0;
      const [lng, lat] = opts.center ?? [0, 0];
      this.center = { lng, lat };
      const self = new Proxy(this, {
        get: (t, k, r) => {
          if (k in t || typeof k === 'symbol') return Reflect.get(t, k, r);
          t.unknown.add(String(k));
          return chain();
        },
      });
      ModelMap.all.push(self);
      if (typeof opts.style === 'string') {
        // A style ADDRESS is fetched first; a failure fires `error` and the
        // style never loads, so `load` never comes (maplibre-gl-dev.mjs:14536-14550).
        this.ask(opts.style, 'Style', (body) => this.loadStyle(JSON.parse(body)), (e) => this.errors.push(`style: ${e}`));
      } else {
        // An inline style loads on the next frame, with no fetch (maplibre-gl-dev.mjs:14551-14558).
        queueMicrotask(() => this.loadStyle(structuredClone(opts.style)));
      }
      return self;
    }

    // ── loading ──
    private asked = new Set<string>();
    /** Lets each address containing `part` be asked again, as MapLibre asks a tile again
     *  when it expires or after it leaves the cache (maplibre-gl-dev.mjs:6067-6086, :6329-6343). */
    forget(part: string) {
      for (const u of [...this.asked]) if (u.includes(part)) this.asked.delete(u);
    }
    private ask(url: string, kind: string, ok?: (body: string) => void, fail?: (e: unknown) => void) {
      const to = this.opts.transformRequest ? this.opts.transformRequest(url, kind).url : url;
      if (this.asked.has(to)) return;
      this.asked.add(to);
      this.asks.push(to);
      this.pending++;
      fetch(to)
        .then((r: S) => { if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status }); return r.text(); })
        .then((body: string) => ok?.(body), (e: unknown) => fail?.(e))
        .finally(() => { this.pending--; this.queueCheck(); });
    }
    private loadStyle(json: S) {
      this.style = json;
      this.sources = { ...json.sources };
      this.layers = [...json.layers];
      // The style is in and its layers can be added to, before anything has landed
      // (maplibre-gl-dev.mjs:14565-14583).
      this.fire('style.load', {});
      // A sprite is fetched with the style, whatever the zoom (maplibre-gl-dev.mjs:14572).
      if (typeof json.sprite === 'string') this.ask(`${json.sprite}.json`, 'SpriteJSON');
      // A tiled source with its tiles inline fires `sourcedata` (metadata, then content)
      // with no tile a frame after load, at any zoom (maplibre-gl-dev.mjs:2400-2403, :2836-2851).
      for (const [sourceId, src] of Object.entries(this.sources)) {
        if (!Array.isArray(src.tiles)) continue;
        queueMicrotask(() => {
          this.fire('sourcedata', { dataType: 'source', sourceId, sourceDataType: 'metadata' });
          this.fire('sourcedata', { dataType: 'source', sourceId, sourceDataType: 'content' });
        });
      }
      this.askInView();
      this.queueCheck();
    }
    /** Asks for what the layers shown at this zoom need: a GeoJSON file, a TileJSON,
     *  one tile, and the letters of a label (glyphs, only when the style names an
     *  address for them; with none, MapLibre draws letters itself,
     *  maplibre-gl-dev.mjs:1560-1566). */
    private askInView() {
      if (!this.style) return;
      for (const layer of this.layers) {
        if (!layer.source || !shown(layer, this.zoom)) continue;
        const src = this.sources[layer.source];
        if (!src) continue;
        const remote = typeof src.data === 'string' || typeof src.url === 'string' || Array.isArray(src.tiles);
        const fromSource = layer.source;
        // A GeoJSON source is tiled like any other, so its file landing lands a tile and
        // fires `sourcedata` naming it (maplibre-gl-dev.mjs:3999, :6087-6101, :14915-14921).
        if (typeof src.data === 'string') this.ask(new URL(src.data, window.location.href).href, 'Source',
          () => this.fire('sourcedata', { dataType: 'source', sourceId: fromSource, tile: { latestFeatureIndex: {} }, coord: {} }));
        if (typeof src.url === 'string') this.ask(src.url, 'Source');
        if (Array.isArray(src.tiles)) {
          // MapLibre asks every square covering the view (maplibre-gl-dev.mjs:6227-6235); the
          // model asks the one under the camera's centre.
          const z = Math.min(Math.floor(this.zoom), src.maxzoom ?? 22);
          const [x, y] = squareAt([this.center.lng, this.center.lat], z);
          const key = `${z}/${x}/${y}`;
          const sourceId = layer.source;
          const held = (this.landed[sourceId] ??= new Set());
          // Past the source's maxzoom the tile is the same square, overscaled (maplibre-gl-dev.mjs:6227-6235).
          const overscaledZ = Math.max(z, Math.floor(this.zoom));
          const tile = (data: boolean) => ({ tileID: { overscaledZ, canonical: { z, x, y } }, latestFeatureIndex: data ? {} : null });
          // A landed tile fires `sourcedata` naming its source and the tile; a failed one
          // fires `error`, never `data` (maplibre-gl-dev.mjs:6098-6101, :14917-14921, :6018-6020).
          // A parsed tile carries a feature index; a vector 404 loads as an empty tile with
          // none (worker :113-117, :250; maplibre-gl-dev.mjs:2950-2952, :5186-5192).
          const landed = (data: boolean) => {
            if (data) held.add(key); else held.delete(key);
            this.fire('sourcedata', { dataType: 'source', sourceId, tile: tile(data), coord: tile(data).tileID });
          };
          const failed = (e: unknown) => {
            held.delete(key);
            this.errors.push(`tile ${sourceId} ${key}: ${e}`);
            this.fire('error', { error: e, sourceId, tile: tile(false) });
          };
          this.ask(src.tiles[0].replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), 'Tile',
            () => landed(true), (e: unknown) => {
              // Any 404 fires no `error` (maplibre-gl-dev.mjs:6020).
              if ((e as { status?: number } | null)?.status !== 404) failed(e);
              else if (src.type === 'vector') landed(false);
              else held.delete(key);
            });
        }
        if (remote && layer.type === 'symbol' && layer.layout?.['text-field'] !== undefined && this.style.glyphs) {
          const stack = (layer.layout['text-font'] ?? DEFAULT_STACK.split(',')).join(',');
          this.ask(this.style.glyphs.replace('{fontstack}', stack).replace('{range}', '0-255'), 'Glyphs');
        }
      }
    }
    /** `load` once the style and everything in use has loaded or failed; `idle`
     *  when loaded and no camera is moving (maplibre-gl-dev.mjs:26603-26611,
     *  :14640-14645; errored sources and tiles count as loaded, :5988-5995). */
    private queueCheck() {
      if (this.checkQueued) return;
      this.checkQueued = true;
      queueMicrotask(() => {
        this.checkQueued = false;
        if (!this.style || this.pending > 0) return;
        if (!this.loadFired) { this.loadFired = true; this.fire('load', {}); }
        if (this.moving === 0) this.fire('idle', {});
      });
    }

    // ── events ──
    on(type: string, a: unknown, b?: unknown) {
      const fn = (typeof a === 'function' ? a : b) as Listener;
      const key = typeof a === 'string' ? `${type}:${a}` : type;
      if (!this.listeners.has(key)) this.listeners.set(key, new Set());
      this.listeners.get(key)!.add(fn);
      return this;
    }
    off(type: string, a: unknown, b?: unknown) {
      const fn = (typeof a === 'function' ? a : b) as Listener;
      this.listeners.get(typeof a === 'string' ? `${type}:${a}` : type)?.delete(fn);
      return this;
    }
    once(type: string, fn: Listener) {
      const wrap: Listener = (e) => { this.off(type, wrap); fn(e); };
      return this.on(type, wrap);
    }
    fire(type: string, e: S) {
      for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type, target: this, ...e });
    }

    // ── camera ──
    private place(o: S) {
      if (typeof o.zoom === 'number') this.zoom = o.zoom;
      if (typeof o.pitch === 'number') this.pitch = o.pitch;
      if (typeof o.bearing === 'number') this.bearing = o.bearing;
      if (o.center) this.center = Array.isArray(o.center) ? { lng: o.center[0], lat: o.center[1] } : o.center;
    }
    private settleMove(o: S) {
      this.place(o);
      this.fire('moveend', {});
      this.askInView();
      this.queueCheck();
    }
    jumpTo(o: S) {
      this.camera.push(['jumpTo', o]);
      this.settleMove(o);
      return this;
    }
    /** An animated move holds `idle` until it ends; duration 0 or animate:false
     *  is a jump (maplibre-gl-dev.mjs:22663-22671, :22974-22984). */
    private animate(kind: string, o: S, defaultMs: number) {
      this.camera.push([kind, o]);
      const ms = o.animate === false ? 0 : (o.duration ?? defaultMs);
      if (ms === 0) { this.settleMove(o); return this; }
      this.moving++;
      setTimeout(() => { this.moving--; this.settleMove(o); }, ms);
      return this;
    }
    easeTo(o: S) { return this.animate('easeTo', o, 500); }
    flyTo(o: S) { return this.animate('flyTo', o, 1000); }
    project([lng, lat]: [number, number]) { return { x: (lng - this.center.lng) * 2 ** this.zoom, y: (this.center.lat - lat) * 2 ** this.zoom }; }
    fitBounds(_b: unknown, o: S = {}) { return this.animate('fitBounds', o, 500); }
    setCenter(c: unknown) { this.place({ center: c }); return this; }
    getZoom() { return this.zoom; }
    getPitch() { return this.pitch; }
    getBearing() { return this.bearing; }
    getCenter() { const { lng, lat } = this.center; return { lng, lat, toArray: () => [lng, lat] }; }
    getBounds() {
      return { getWest: () => -180, getSouth: () => -85, getEast: () => 180, getNorth: () => 85, toArray: () => [[-180, -85], [180, 85]] };
    }
    getMinZoom() { return this.opts.minZoom ?? 0; }
    getMaxZoom() { return this.opts.maxZoom ?? 22; }
    getMinPitch() { return 0; }
    getMaxPitch() { return this.opts.maxPitch ?? 60; }
    getPixelRatio() { return 1; }
    isMoving() { return this.moving > 0; }
    isZooming() { return false; }
    getProjection() { return this.projection; }
    setProjection(p: S) { this.projection = p; return this; }
    sky: S | undefined = undefined;
    setSky(s: S) { this.sky = s; return this; }

    // ── style ──
    addSource(id: string, spec: S) {
      if (this.sources[id]) { this.errors.push(`source ${id} exists`); return this; }
      this.sources[id] = spec;
      this.askInView();
      this.queueCheck();
      return this;
    }
    getSource(id: string) {
      const spec = this.sources[id];
      if (!spec) return undefined;
      if (!this.sourceHandles.has(id)) {
        this.sourceHandles.set(id, {
          type: spec.type, setData: (d: unknown) => { spec.data = d; }, setTiles: () => undefined, getData: async () => spec.data,
          // A diff by feature id, removes before adds (maplibre-gl-dev.mjs:3387-3403).
          updateData: (d: S) => {
            const byId = new Map((spec.data?.features ?? []).map((f: S) => [f.id, f]));
            for (const fid of d.remove ?? []) byId.delete(fid);
            for (const f of d.add ?? []) byId.set(f.id, f);
            spec.data = { type: 'FeatureCollection', features: [...byId.values()] };
          },
        });
      }
      return this.sourceHandles.get(id);
    }
    removeSource(id: string) { delete this.sources[id]; this.sourceHandles.delete(id); return this; }
    /** A missing source, a taken id or a missing `before` is an `error` event,
     *  and the layer is not added (MapLibre's Style.addLayer). */
    addLayer(layer: S, before?: string) {
      if (this.layers.some((l) => l.id === layer.id)) { this.errors.push(`layer ${layer.id} exists`); return this; }
      if (layer.source && typeof layer.source === 'string' && !this.sources[layer.source]) { this.errors.push(`layer ${layer.id}: no source ${layer.source}`); return this; }
      const at = before === undefined ? -1 : this.layers.findIndex((l) => l.id === before);
      if (before !== undefined && at === -1) { this.errors.push(`layer ${layer.id}: no layer ${before} to go before`); return this; }
      if (at === -1) this.layers.push(layer); else this.layers.splice(at, 0, layer);
      this.askInView();
      this.queueCheck();
      return this;
    }
    getLayer(id: string) { return this.layers.find((l) => l.id === id); }
    removeLayer(id: string) { this.layers = this.layers.filter((l) => l.id !== id); return this; }
    setLayoutProperty(id: string, k: string, v: unknown) {
      const l = this.getLayer(id);
      if (l) { l.layout = { ...l.layout, [k]: v }; this.askInView(); this.queueCheck(); }
      return this;
    }
    getLayoutProperty(id: string, k: string) { return this.getLayer(id)?.layout?.[k]; }
    setLayerZoomRange(id: string, minzoom: number, maxzoom: number) {
      const l = this.getLayer(id);
      if (l) { l.minzoom = minzoom; l.maxzoom = maxzoom; this.askInView(); this.queueCheck(); }
      return this;
    }
    setPaintProperty(id: string, k: string, v: unknown) { const l = this.getLayer(id); if (l) l.paint = { ...l.paint, [k]: v }; return this; }
    getPaintProperty(id: string, k: string) { return this.getLayer(id)?.paint?.[k]; }
    setFilter(id: string, f: unknown) { const l = this.getLayer(id); if (l) l.filter = f; return this; }
    moveLayer() { return this; }
    getStyle() { return { ...this.style, sources: this.sources, layers: this.layers }; }
    private images = new Set<string>();
    addImage(id: string) { this.images.add(id); return this; }
    hasImage(id: string) { return this.images.has(id); }
    updateImage() { return this; }
    removeImage(id: string) { this.images.delete(id); return this; }
    getCanvas() { return (this.canvas ??= document.createElement('canvas')); }
    getCanvasContainer() { return this.opts.container; }
    getContainer() { return this.opts.container; }
    queryRenderedFeatures() { return []; }
    project() { return { x: 0, y: 0 }; }
    unproject() { return { lng: 0, lat: 0 }; }
    triggerRepaint() { return this; }
    resize() { return this; }
    remove() { this.listeners.clear(); }
  }

  /** What the page asked of each popup it opened, and the element it stands in. */
  const popups: S[] = [];
  class Popup {
    private el = document.createElement('div');
    constructor(opts: S) { popups.push({ ...opts, el: this.el }); }
    setLngLat() { return this; }
    setHTML(html: string) { this.el.innerHTML = `<div class="maplibregl-popup-content">${html}</div>`; return this; }
    addTo(map: ModelMap) { map.getContainer().append(this.el); return this; }
    getElement() { return this.el; }
    on() { return this; }
    remove() { this.el.remove(); return this; }
  }
  /** One with an element of its own holds it in the map's container; where it stands there is the real map's work. */
  class Marker {
    constructor({ element }: S = {}) {
      if (!(element instanceof HTMLElement)) return chain() as Marker;
      const self: unknown = new Proxy({}, { get: (_t, k) => (...[map]: ModelMap[]) => { if (k === 'addTo') map.getContainer().append(element); if (k === 'remove') element.remove(); return self; } });
      return self as Marker;
    }
  }
  class GeoJSONSource {}
  return { ModelMap, Popup, popups, Marker, GeoJSONSource, ON_MAC, shown, squareAt };
});

vi.mock('maplibre-gl', () => ({
  Map: model.ModelMap,
  Popup: model.Popup,
  Marker: model.Marker,
  GeoJSONSource: model.GeoJSONSource,
  setWorkerUrl: () => undefined,
  getVersion: () => '6.7.0',
  addProtocol: () => undefined,
  removeProtocol: () => undefined,
}));

// framer-motion (MapControls.tsx:4) runs DOM animations that happy-dom rejects
// on unmount. The map's load and idle do not touch them: plain elements stand in.
vi.mock('framer-motion', async () => {
  const React = await import('react');
  const made = new Map<string, unknown>();
  const motionProps = new Set(['initial', 'animate', 'exit', 'transition', 'variants', 'whileHover', 'whileTap', 'whileFocus', 'whileInView', 'layout', 'layoutId']);
  const motion = new Proxy({}, {
    get: (_t, tag: string) => {
      if (!made.has(tag)) {
        const Plain = React.forwardRef((p: Record<string, unknown>, ref) =>
          React.createElement(tag, { ...Object.fromEntries(Object.entries(p).filter(([k]) => !motionProps.has(k))), ref }));
        Plain.displayName = `motion.${tag}`;
        made.set(tag, Plain);
      }
      return made.get(tag);
    },
  });
  return { motion, AnimatePresence: ({ children }: { children: unknown }) => children };
});

// Imported after the mock, so the page's map is the model.
const { default: OsirisMap } = await import('./OsirisMap');

const PARENT = 'http://127.0.0.1:5333';
// Paths, not URLs: under happy-dom `URL` is the DOM's, which node:fs refuses.
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACK = join(REPO, 'tools', 'basemap-made-up', 'pack');
const ARCGIS = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const offMac = (url: string) => !model.ON_MAC.has(new URL(url, window.location.href).hostname);

/** The network, refused: every host off this Mac rejects the way a dead link
 *  does. The page's own server answers /basemap/ from the made-up pack and 404s
 *  the rest. A plain object, not a Response, so no stream timer is involved. */
const network = { up: false, cartoMissing: false, refused: [] as string[], served: [] as string[] };
/** `up` answers CARTO as the live network would: its style from the fork's own
 *  copy (public/dark-matter-style.json), anything else on its hosts empty, or
 *  404 when `cartoMissing`. */
const CARTO_COPY = readFileSync(join(REPO, 'public', 'dark-matter-style.json'), 'utf8');
function refusingFetch(input: unknown): Promise<unknown> {
  const url = new URL(String(input), window.location.href);
  let body: string | null = null;
  if (network.up && url.hostname.endsWith('cartocdn.com')) {
    body = url.pathname.endsWith('/style.json') ? CARTO_COPY : network.cartoMissing ? null : '{}';
  } else if (!model.ON_MAC.has(url.hostname)) {
    network.refused.push(url.href);
    return Promise.reject(new TypeError(`network refused: ${url.hostname}`));
  } else {
    const name = url.pathname.startsWith('/basemap/') ? url.pathname.slice('/basemap/'.length) : '';
    const file = /^[\w.-]+$/.test(name) ? join(PACK, name) : null;
    body = file && existsSync(file) ? readFileSync(file, 'utf8') : null;
    if (body !== null) network.served.push(url.pathname);
  }
  const text = body ?? 'not found';
  return Promise.resolve({
    ok: body !== null, status: body !== null ? 200 : 404,
    text: async () => text, json: async () => JSON.parse(text), arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  });
}

/** Lets every queued promise, map event and React update run. No timer moves. */
async function settle() {
  for (let i = 0; i < 60; i++) await act(async () => { await Promise.resolve(); });
}

/** Whether a point lies inside a polygon's outer ring (holes are not read). */
function inside([x, y]: [number, number], geometry: Spec | undefined): boolean {
  if (geometry?.type !== 'Polygon') return false;
  const ring: number[][] = geometry.coordinates[0];
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * What the eye sees at a point at zoom z among the layers `ids`, bottom first. Read top
 * down: a background paints and covers what is under it; a fill of inline GeoJSON paints
 * and covers inside its polygons that its filter keeps, read by MapLibre's own filter at
 * the integer zoom MapLibre reads it at; a layer on tiles paints where a square of its source
 * landed with data, a square drawn for a view up to 3 zooms out and 10 in
 * (maplibre-gl-dev.mjs:5942-5945, :6148-6149, :6306-6310); a layer on a file paints
 * wherever it is shown.
 */
function seenAt(map: InstanceType<typeof model.ModelMap>, ids: string[], z: number, point: [number, number]): string[] {
  const seen: string[] = [];
  const view = Math.floor(z);
  for (const l of [...map.layers].reverse()) {
    if (!ids.includes(l.id) || !model.shown(l, z)) continue;
    if (l.type === 'background') { seen.push(l.id); break; }
    const src: Spec | undefined = map.sources[l.source];
    if (Array.isArray(src?.tiles)) {
      const near = [...(map.landed[l.source] ?? [])].some((key) => {
        const [sz, sx, sy] = key.split('/').map(Number);
        const [px, py] = model.squareAt(point, sz);
        return sz >= view - 10 && sz <= view + 3 && px === sx && py === sy;
      });
      if (near) seen.push(l.id);
    } else if (src && typeof src.data === 'object') {
      const kept = featureFilter(l.filter, `layers.${l.id}.filter`).filter;
      if (l.type === 'fill' && (src.data.features ?? []).some((f: Spec) => inside(point, f.geometry) && kept({ zoom: view }, f as never))) { seen.push(l.id); break; }
    } else {
      seen.push(l.id);
    }
  }
  return seen.reverse();
}

type Mounted = {
  map: InstanceType<typeof model.ModelMap>;
  ready: () => unknown[];
  send: (verb: Record<string, unknown>) => Promise<Record<string, unknown>[]>;
  rerender: (over: Spec) => Promise<void>;
};

let root: Root | null = null;
let stopDoor: (() => void) | null = null;

/**
 * The page's own wiring, cut to the parts this test drives: OsirisMap's
 * onSettled says ready through announceDoorReady (page.tsx:475-477, :1432), and
 * the door's apply turns a verb into the same prop the page sets
 * (page.tsx:512-523; mapStyle as page.tsx:1436 passes it).
 */
async function mount(search: string): Promise<Mounted> {
  // One page at a time: a test that opens a second one leaves none of the first behind.
  if (root) await act(async () => { root!.unmount(); });
  window.history.replaceState(null, '', `/${search}`);
  const parent = { postMessage: vi.fn() };
  const framed = new Proxy(window, { get: (t, k) => (k === 'parent' ? parent : Reflect.get(t, k, t)) }) as unknown as Window;
  let props: Spec = {
    data: {},
    activeLayers: { ...DEFAULT_ACTIVE_LAYERS },
    projection: 'globe',
    mapStyle: 'dark',
    flyToLocation: null,
    onSettled: () => announceDoorReady(framed, { allowedOrigins: [PARENT] }),
  };
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(OsirisMap, props as never)); });
  const pending: Command[] = [], answers = new Map<Command, Answer>();
  stopDoor = installControlDoor(window as unknown as Window, {
    allowedOrigins: [PARENT],
    readContext: () => ({ knownLayerIds: Object.keys(props.activeLayers), capabilities: {}, cameraIds: null, pinIds: new Set() }),
    apply: (command, answer) => { pending.push(command); if (answer) answers.set(command, answer); },
  });
  const rerender = async (over: Spec) => {
    props = { ...props, ...over };
    await act(async () => { root!.render(createElement(OsirisMap, props as never)); });
    await settle();
  };
  let n = 0;
  const send = async (verb: Record<string, unknown>) => {
    const source = { postMessage: vi.fn() };
    const event = new MessageEvent('message', { data: { v: PROTOCOL, id: `o${++n}`, ...verb }, origin: PARENT });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);
    await settle();
    for (const c of pending.splice(0)) {
      if (c.verb === 'fly_to') props = { ...props, flyToLocation: { lat: c.lat, lng: c.lng, zoom: c.zoom, ts: n } };
      if (c.verb === 'set_basemap') props = { ...props, mapStyle: c.style === 'satellite' ? ARCGIS : 'dark' };
      if (c.verb === 'set_look') props = { ...props, look: wearing(c.look, c.ground, c.colours, c.colour) };
      if (c.verb === 'picture') props = { ...props, pictureAsk: { answer: answers.get(c)! } };
      if (c.verb === 'set_projection') props = { ...props, projection: c.projection === 'mercator' ? 'mercator' : 'globe' };
    }
    await rerender({});
    return source.postMessage.mock.calls.map((call) => call[0] as Record<string, unknown>);
  };
  await settle();
  const map = model.ModelMap.all.at(-1)!;
  return { map, send, rerender, ready: () => parent.postMessage.mock.calls.map((c) => c[0]) };
}

beforeEach(() => {
  (globalThis as Spec).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubGlobal('fetch', refusingFetch);
  // happy-dom has no 2d canvas; the page draws its own icons with one at load.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 1 }) : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => undefined), set: () => true }) as never,
  );
  network.up = false;
  network.cartoMissing = false;
  network.refused.length = 0;
  network.served.length = 0;
  model.ModelMap.all.length = 0;
  model.popups.length = 0;
});

afterEach(async () => {
  stopDoor?.();
  stopDoor = null;
  await act(async () => { root?.unmount(); });
  root = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the model map proves itself first (Law 31)', () => {
  const inline = (over: Spec = {}) => ({
    version: 8,
    sources: { a: { type: 'geojson', data: '/basemap/land.json' } },
    layers: [{ id: 'a', type: 'fill', source: 'a' }],
    ...over,
  });

  it('known-wrong: a style ADDRESS on a refused host never loads', async () => {
    const map = new model.ModelMap({ style: 'https://example.invalid/style.json', zoom: 1.8 });
    const load = vi.fn();
    map.on('load', load);
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(map.errors).toEqual([expect.stringContaining('network refused')]);
  });

  it('known-right: an inline style on this Mac loads, then idles', async () => {
    const map = new model.ModelMap({ style: inline(), zoom: 1.8 });
    const seen: string[] = [];
    map.on('load', () => seen.push('load'));
    map.on('idle', () => seen.push('idle'));
    await settle();
    expect(seen.slice(0, 2)).toEqual(['load', 'idle']);
    expect(map.asks.filter(offMac)).toEqual([]);
  });

  it('an animated move holds idle until it ends; a jump does not', async () => {
    const map = new model.ModelMap({ style: inline(), zoom: 1.8 });
    await settle();
    const idle = vi.fn();
    map.on('idle', idle);
    map.easeTo({ pitch: 20, duration: 1200 });
    await settle();
    expect(idle).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1200);
    await settle();
    expect(idle).toHaveBeenCalledTimes(1);
    map.jumpTo({ pitch: 0 });
    await settle();
    expect(idle).toHaveBeenCalledTimes(2);
  });

  it('a layer below its minzoom asks for nothing, and asks once the camera reaches it', async () => {
    const map = new model.ModelMap({
      style: inline({
        sources: { t: { type: 'vector', tiles: ['https://t.example/{z}/{x}/{y}.mvt'] } },
        layers: [{ id: 't', type: 'line', source: 't', minzoom: 6 }],
      }),
      zoom: 5.99,
    });
    await settle();
    expect(map.asks).toEqual([]);
    map.jumpTo({ zoom: 6 });
    await settle();
    expect(map.asks).toEqual(['https://t.example/6/32/32.mvt']);
  });

  it('every tiled source fires sourcedata with no tile at load; a landed tile fires one with it, a refused one none', async () => {
    network.up = true;
    const map = new model.ModelMap({
      style: inline({
        sources: {
          landed: { type: 'vector', tiles: ['https://tiles-a.basemaps.cartocdn.com/{z}/{x}/{y}.mvt'] },
          refused: { type: 'vector', tiles: ['https://t.example/{z}/{x}/{y}.mvt'] },
        },
        layers: [{ id: 'l', type: 'line', source: 'landed' }, { id: 'r', type: 'line', source: 'refused' }],
      }),
      zoom: 6,
    });
    const tiles: string[] = [];
    const bare: string[] = [];
    const withData: string[] = [];
    map.on('sourcedata', (e: Spec) => {
      (e.tile ? tiles : bare).push(e.sourceId);
      if (e.tile?.latestFeatureIndex) withData.push(e.sourceId);
    });
    await settle();
    expect(map.asks).toHaveLength(2);
    expect(network.refused).toEqual(['https://t.example/6/32/32.mvt']);
    expect(bare).toEqual(['landed', 'landed', 'refused', 'refused']);
    expect(tiles).toEqual(['landed']);
    expect(withData).toEqual(['landed']);
  });

  it('a GeoJSON source whose file lands fires sourcedata with a tile, naming itself; a refused one none', async () => {
    const map = new model.ModelMap({
      style: inline({
        sources: {
          a: { type: 'geojson', data: '/basemap/land.json' },
          gone: { type: 'geojson', data: 'https://t.example/gone.json' },
        },
        layers: [{ id: 'a', type: 'fill', source: 'a' }, { id: 'g', type: 'fill', source: 'gone' }],
      }),
      zoom: 6,
    });
    const tiles: string[] = [];
    map.on('sourcedata', (e: Spec) => { if (e.tile) tiles.push(e.sourceId); });
    await settle();
    expect(network.served).toEqual(['/basemap/land.json']);
    expect(network.refused).toEqual(['https://t.example/gone.json']);
    expect(tiles).toEqual(['a']);
  });

  it('a vector tile answered 404 lands empty, firing sourcedata with a tile that carries no data; a raster 404 and a refused tile none', async () => {
    const map = new model.ModelMap({
      style: inline({
        sources: {
          missing: { type: 'vector', tiles: ['/no-such-tiles/{z}/{x}/{y}.mvt'] },
          picture: { type: 'raster', tiles: ['/no-such-raster/{z}/{x}/{y}.png'] },
          refused: { type: 'vector', tiles: ['https://t.example/{z}/{x}/{y}.mvt'] },
        },
        layers: [
          { id: 'm', type: 'line', source: 'missing' },
          { id: 'p', type: 'raster', source: 'picture' },
          { id: 'r', type: 'line', source: 'refused' },
        ],
      }),
      zoom: 6,
    });
    const tiles: string[] = [];
    const withData: string[] = [];
    map.on('sourcedata', (e: Spec) => {
      if (e.tile) tiles.push(e.sourceId);
      if (e.tile?.latestFeatureIndex) withData.push(e.sourceId);
    });
    await settle();
    expect(map.asks).toEqual(['/no-such-tiles/6/32/32.mvt', '/no-such-raster/6/32/32.png', 'https://t.example/6/32/32.mvt']);
    expect(network.refused).toEqual(['https://t.example/6/32/32.mvt']);
    expect(tiles).toEqual(['missing']);
    expect(withData).toEqual([]);
  });

  it('a tile is the square under the camera\'s centre; a refused one fires error naming its source and square, and only a landed square is held', async () => {
    network.up = true;
    const map = new model.ModelMap({
      style: inline({
        sources: {
          landed: { type: 'vector', tiles: ['https://tiles-a.basemaps.cartocdn.com/{z}/{x}/{y}.mvt'] },
          refused: { type: 'vector', tiles: ['https://t.example/{z}/{x}/{y}.mvt'] },
        },
        layers: [{ id: 'l', type: 'line', source: 'landed' }, { id: 'r', type: 'line', source: 'refused' }],
      }),
      zoom: 8,
      center: [-9.14, 38.72],
    });
    const errors: Spec[] = [];
    map.on('error', (e: Spec) => errors.push({ sourceId: e.sourceId, square: e.tile?.tileID?.canonical, data: e.tile?.latestFeatureIndex }));
    await settle();
    expect(network.refused).toEqual(['https://t.example/8/121/98.mvt']);
    expect(errors).toEqual([{ sourceId: 'refused', square: { z: 8, x: 121, y: 98 }, data: null }]);
    expect([...map.landed.landed]).toEqual(['8/121/98']);
    expect([...map.landed.refused]).toEqual([]);
  });

  it('a tile past its source\'s maxzoom names the zoom it was asked at; a forgotten address is asked again; a GeoJSON diff removes before it adds', async () => {
    network.up = true;
    const map = new model.ModelMap({
      style: inline({
        sources: {
          sq: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
          t: { type: 'vector', maxzoom: 14, tiles: ['https://tiles-a.basemaps.cartocdn.com/{z}/{x}/{y}.mvt'] },
        },
        layers: [{ id: 'sq', type: 'fill', source: 'sq' }, { id: 't', type: 'line', source: 't' }],
      }),
      zoom: 16,
      center: [5, 5],
    });
    const tiles: Spec[] = [];
    map.on('sourcedata', (e: Spec) => { if (e.tile?.tileID) tiles.push(e.tile.tileID); });
    await settle();
    const [x, y] = model.squareAt([5, 5], 14);
    expect(tiles).toEqual([{ overscaledZ: 16, canonical: { z: 14, x, y } }]);
    map.jumpTo({});
    await settle();
    expect(map.asks.filter((u) => u.includes('cartocdn'))).toHaveLength(1);
    map.forget('cartocdn');
    map.jumpTo({});
    await settle();
    expect(map.asks.filter((u) => u.includes('cartocdn'))).toHaveLength(2);
    const f = (id: string) => ({ type: 'Feature', id, properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } });
    map.getSource('sq')!.updateData({ add: [f('a'), f('b')] });
    map.getSource('sq')!.updateData({ remove: ['a', 'b'], add: [f('a')] });
    expect(map.sources.sq.data.features.map((g: Spec) => g.id)).toEqual(['a']);
  });

  describe('what the eye sees at a point', () => {
    const square = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] };
    const IDS = ['bg', 'f', 'sq', 't', 'top'];
    const made = async () => {
      network.up = true;
      const map = new model.ModelMap({
        style: inline({
          sources: {
            f: { type: 'geojson', data: '/basemap/land.json' },
            sq: { type: 'geojson', data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: square }] } },
            t: { type: 'vector', tiles: ['https://tiles-a.basemaps.cartocdn.com/{z}/{x}/{y}.mvt'] },
          },
          layers: [
            { id: 'bg', type: 'background' },
            { id: 'f', type: 'fill', source: 'f' },
            { id: 'sq', type: 'fill', source: 'sq' },
            { id: 't', type: 'line', source: 't' },
            { id: 'top', type: 'background', layout: { visibility: 'none' } },
          ],
        }),
        zoom: 6,
        center: [5, 5],
      });
      await settle();
      // Wrapped: the model answers any unknown key, `then` too, so a bare map would be awaited as a promise.
      return { map };
    };

    it('known-right: inside the polygon and the landed square, the tile and the polygon over it; outside both, the file over the background', async () => {
      const { map } = await made();
      expect([...map.landed.t]).toEqual(['6/32/31']);
      expect(seenAt(map, IDS, 6, [5, 5])).toEqual(['sq', 't']);
      expect(seenAt(map, IDS, 6, [-50, -50])).toEqual(['bg', 'f']);
      expect(seenAt(map, IDS, 6, [5, -5])).toEqual(['bg', 'f']);
    });

    it('a landed square stands in for a view up to 3 zooms out and 10 in, no further', async () => {
      const { map } = await made();
      expect([2, 3, 16, 17].map((z) => [z, seenAt(map, IDS, z, [5, 5])])).toEqual([
        [2, ['sq']], [3, ['sq', 't']], [16, ['sq', 't']], [17, ['sq']],
      ]);
    });

    it('known-wrong: a background on top covers everything under it', async () => {
      const { map } = await made();
      map.setLayoutProperty('top', 'visibility', 'visible');
      expect(seenAt(map, IDS, 6, [5, 5])).toEqual(['top']);
      expect(seenAt(map, IDS, 6, [-50, -50])).toEqual(['top']);
    });

    it('a fill paints only the polygons its filter keeps, read at the integer zoom', async () => {
      const { map } = await made();
      map.layers.find((l: Spec) => l.id === 'sq')!.filter = ['<=', ['zoom'], 6];
      expect(seenAt(map, IDS, 6.9, [5, 5])).toEqual(['sq', 't']);
      expect(seenAt(map, IDS, 7, [5, 5])).toEqual(['bg', 'f', 't']);
    });
  });
});

describe('with the network refused, the globe still says ready and answers', () => {
  it('opens on the built-in map: ready comes, a place order is answered, nothing off the Mac is asked below zoom 6', async () => {
    const page = await mount('?control=1');
    expect(page.ready()).toEqual([{ v: PROTOCOL, ready: true }]);
    expect(page.map.errors).toEqual([]);
    expect(page.map.asks.filter(offMac)).toEqual([]);
    // The page used nothing the model does not know.
    expect([...page.map.unknown]).toEqual([]);

    const lisbon = await page.send({ verb: 'fly_to', lat: 38.72, lng: -9.14, zoom: 5 });
    expect(lisbon).toEqual([{ v: PROTOCOL, ok: true, id: 'o1', verb: 'fly_to', changed: { lat: 38.72, lng: -9.14, zoom: 5 } }]);
    expect(page.map.camera.at(-1)).toEqual(['flyTo', expect.objectContaining({ center: [-9.14, 38.72], zoom: 5 })]);
    vi.advanceTimersByTime(2000);
    await settle();
    expect(page.map.asks.filter(offMac)).toEqual([]);

    // Looking closer is the only thing that reaches for CARTO; refused, the
    // order is still answered.
    const closer = await page.send({ verb: 'fly_to', lat: 38.72, lng: -9.14, zoom: 10 });
    expect(closer).toEqual([expect.objectContaining({ ok: true, id: 'o2', verb: 'fly_to' })]);
    vi.advanceTimersByTime(2000);
    await settle();
    const deep = page.map.asks.filter(offMac);
    expect(deep.length).toBeGreaterThan(0);
    expect(deep.every((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toBe(true);
    expect(page.ready()).toHaveLength(1);
  });

  it('with tiles=local: ready comes, and neither CARTO nor the satellite is ever asked, even close in', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(page.ready()).toEqual([{ v: PROTOCOL, ready: true }]);

    const sat = await page.send({ verb: 'set_basemap', style: 'satellite' });
    expect(sat).toEqual([expect.objectContaining({ ok: true, verb: 'set_basemap' })]);
    const closer = await page.send({ verb: 'fly_to', lat: 35.68, lng: 139.69, zoom: 12 });
    expect(closer).toEqual([expect.objectContaining({ ok: true, verb: 'fly_to' })]);
    vi.advanceTimersByTime(2000);
    await settle();

    expect(page.map.asks.filter(offMac)).toEqual([]);
    expect(network.refused).toEqual([]);
    expect(Object.values(page.map.sources).some((s) => JSON.stringify(s).includes('cartocdn'))).toBe(false);
    expect(page.map.getSource('satellite-tiles')).toBeUndefined();
  });

  it('every built-in file the map asks for is in the pack', async () => {
    const page = await mount('?control=1');
    const local = page.map.asks.filter((u) => !offMac(u));
    expect(local.length).toBeGreaterThan(0);
    for (const u of local) expect(network.served).toContain(new URL(u).pathname);
  });
});

// Which country border lines the loaded style draws at each zoom, by the same
// rule that decides what the model map asks for.
describe('one country border line at every zoom', () => {
  const ZOOMS = [1.8, 5.99, 6, 8, 14];
  const BORDERS = ['bm-borders', 'boundary_country_inner', 'boundary_country_outline'];
  const drawn = (page: Mounted, z: number) =>
    BORDERS.filter((id) => { const l = page.map.getLayer(id); return l !== undefined && model.shown(l, z); });

  it('with CARTO in the style: the built-in borders below zoom 6, only CARTO\'s from 6', async () => {
    const page = await mount('?control=1');
    const carto = ['boundary_country_inner', 'boundary_country_outline'];
    expect(ZOOMS.map((z) => [z, drawn(page, z)])).toEqual([
      [1.8, ['bm-borders']],
      [5.99, ['bm-borders']],
      [6, carto],
      [8, carto],
      [14, carto],
    ]);
  });

  it('with tiles=local: the built-in borders at every zoom', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(ZOOMS.map((z) => [z, drawn(page, z)])).toEqual(ZOOMS.map((z) => [z, ['bm-borders']]));
  });
});

// Which land and sea the loaded style paints at each zoom. CARTO's land is its
// background, so the built-in land and sea must end where CARTO's begin.
describe('one land and sea at every zoom', () => {
  const ZOOMS = [1.8, 5.99, 6, 8, 14];
  const GROUND = ['bm-water', 'bm-land', 'bm-lakes', 'background', 'water'];
  const PACK = ['bm-water', 'bm-land', 'bm-lakes'];
  const painted = (page: Mounted, z: number) =>
    GROUND.filter((id) => { const l = page.map.getLayer(id); return l !== undefined && model.shown(l, z); });

  const SPLIT: [number, number] = [16.44, 43.508];
  const LISBON: [number, number] = [-9.14, 38.72];

  /** Looks closer, so CARTO's tile is asked for: landed with the network up, refused without. */
  const lookCloser = async (page: Mounted, [lng, lat]: [number, number] = SPLIT, zoom = 8) => {
    await page.send({ verb: 'fly_to', lat, lng, zoom });
    vi.advanceTimersByTime(2000);
    await settle();
  };

  it('with CARTO in the style: the built-in land and sea below zoom 6, only CARTO\'s from 6', async () => {
    network.up = true;
    const page = await mount('?control=1');
    await lookCloser(page);
    expect(page.map.asks.some((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toBe(true);
    const carto = ['background', 'water'];
    expect(ZOOMS.map((z) => [z, seenAt(page.map, GROUND, z, SPLIT)])).toEqual([
      [1.8, PACK],
      [5.99, PACK],
      [6, carto],
      [8, carto],
      [14, carto],
    ]);
  });

  it('with CARTO reached, then the network cut: a square CARTO refuses shows the built-in land and sea, the square it reached CARTO\'s', async () => {
    network.up = true;
    const page = await mount('?control=1');
    await lookCloser(page);
    network.up = false;
    await lookCloser(page, LISBON);
    expect(page.map.asks.filter((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toHaveLength(2);
    expect(network.refused.filter((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toHaveLength(1);
    expect(seenAt(page.map, GROUND, 8, LISBON)).toEqual(PACK);
    expect(seenAt(page.map, GROUND, 8, SPLIT)).toEqual(['background', 'water']);
  });

  it('with CARTO reached, then a square answered 404: that square shows the built-in land and sea, the square it reached CARTO\'s', async () => {
    network.up = true;
    const page = await mount('?control=1');
    await lookCloser(page);
    network.cartoMissing = true;
    await lookCloser(page, LISBON);
    expect(page.map.asks.filter((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toHaveLength(2);
    expect(network.refused).toEqual([]);
    expect(seenAt(page.map, GROUND, 8, LISBON)).toEqual(PACK);
    expect(seenAt(page.map, GROUND, 8, SPLIT)).toEqual(['background', 'water']);
  });

  it('with CARTO reached close in, then the network cut and the view 4 zooms out: the square it reached no longer stands in, so the built-in land and sea show', async () => {
    network.up = true;
    const page = await mount('?control=1');
    await lookCloser(page, SPLIT, 12);
    expect(seenAt(page.map, GROUND, 12, SPLIT)).toEqual(['background', 'water']);
    network.up = false;
    await lookCloser(page, SPLIT, 8);
    expect(network.refused.filter((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toHaveLength(1);
    expect(seenAt(page.map, GROUND, 8, SPLIT)).toEqual(PACK);
  });

  it('with CARTO reached, then the network cut and that square asked again and refused: it shows the built-in land and sea', async () => {
    network.up = true;
    const page = await mount('?control=1');
    await lookCloser(page);
    network.up = false;
    page.map.forget('basemaps.cartocdn.com/vectortiles/');
    await lookCloser(page, LISBON);
    await lookCloser(page);
    expect(network.refused.filter((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toHaveLength(2);
    expect(seenAt(page.map, GROUND, 8, SPLIT)).toEqual(PACK);
  });

  it('with CARTO in the style and out of reach: the built-in land and sea at every zoom, CARTO\'s land never', async () => {
    const page = await mount('?control=1');
    await lookCloser(page);
    expect(network.refused.some((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toBe(true);
    // CARTO's water is in range from 6 but has no tile to draw.
    expect(ZOOMS.map((z) => [z, painted(page, z)])).toEqual([
      [1.8, PACK],
      [5.99, PACK],
      [6, [...PACK, 'water']],
      [8, [...PACK, 'water']],
      [14, [...PACK, 'water']],
    ]);
  });

  it('with CARTO in the style and its tiles answered 404: the built-in land and sea at every zoom, CARTO\'s land never', async () => {
    network.up = true;
    network.cartoMissing = true;
    const page = await mount('?control=1');
    await lookCloser(page);
    expect(page.map.asks.some((u) => u.includes('basemaps.cartocdn.com/vectortiles/'))).toBe(true);
    expect(network.refused).toEqual([]);
    // A 404 loads an empty tile: CARTO's water is in range from 6 with nothing to draw.
    expect(ZOOMS.map((z) => [z, painted(page, z)])).toEqual([
      [1.8, PACK],
      [5.99, PACK],
      [6, [...PACK, 'water']],
      [8, [...PACK, 'water']],
      [14, [...PACK, 'water']],
    ]);
  });

  it('with tiles=local: the built-in land and sea at every zoom', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(ZOOMS.map((z) => [z, painted(page, z)])).toEqual(ZOOMS.map((z) => [z, PACK]));
  });
});

// With the network UP, so that on today's code the map loads and the only
// thing between it and ready is the tilt.
describe('the first view snaps to its tilt; ready does not wait for an animation', () => {
  beforeEach(() => { network.up = true; });

  it('jumps to the resting tilt on the first setup and eases only on a later projection change', async () => {
    const page = await mount('?control=1');
    // Ready came with no timer advanced, so no animation stood in its way.
    expect(page.ready()).toHaveLength(1);
    const tilts = page.map.camera.filter(([, o]) => 'pitch' in o);
    expect(tilts).toEqual([['jumpTo', { pitch: 0 }]]);

    await page.send({ verb: 'set_projection', projection: 'mercator' });
    vi.advanceTimersByTime(400);
    await settle();
    await page.send({ verb: 'set_projection', projection: 'globe' });
    expect(page.map.camera.at(-1)).toEqual(['easeTo', { pitch: 20, duration: 1200 }]);
  });

  it('the hologram look snaps to flat', async () => {
    const page = await mount('?control=1&look=hologram');
    expect(page.ready()).toHaveLength(1);
    expect(page.map.camera.filter(([, o]) => 'pitch' in o)).toEqual([['jumpTo', { pitch: 0 }]]);
  });
});

describe('a look in the page\'s address', () => {
  it('the map starts in the look\'s own colours, with the globe\'s edge right under the names', async () => {
    const page = await mount('?control=1&tiles=local&look=white&ground=%23f9f5ee');
    expect(page.map.errors).toEqual([]);
    expect(page.map.getPaintProperty('bm-water', 'background-color')).toBe('#D3DEE9');
    const ids = page.map.layers.map((l: Spec) => l.id);
    expect(ids).toContain('globe-edge');
    expect(ids.indexOf('globe-edge')).toBe(ids.indexOf('bm-country-label') - 1);
    expect(page.ready()).toHaveLength(1);
  });

  it.each([['without one', ''], ['on the hologram', '&look=hologram']])('%s the map has no edge and its own dark sea', async (_name, look) => {
    const page = await mount(`?control=1&tiles=local${look}`);
    expect(page.map.getLayer('globe-edge')).toBeUndefined();
    expect(page.map.getPaintProperty('bm-water', 'background-color')).toBe('#2C353C');
  });
});

describe('the data layers in a look (lib/data-ink.ts)', () => {
  const quakes = (page: Mounted) => [page.map.getPaintProperty('eq-label', 'text-color'), page.map.getPaintProperty('eq-label', 'text-halo-color')];

  it('take the darker colours on a light look, their own again on a dark one', async () => {
    const page = await mount('?control=1&tiles=local&look=white');
    expect(quakes(page)).toEqual(['#9D6204', '#FBFBF9']);
    await page.send({ verb: 'set_look', look: 'dark' });
    expect(quakes(page)).toEqual(['#F9A825', '#000']);
    await page.send({ verb: 'set_look', look: 'wmono' });
    expect(quakes(page)).toEqual(['#9D6204', '#FCFCFC']);
    expect(page.map.errors).toEqual([]);
  });

  it('without a look are the page as it was', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(quakes(page)).toEqual(['#F9A825', '#000']);
    expect(page.map.getPaintProperty('day-night-fill', 'fill-color')).toBe('#000022');
  });

  it('the planes are drawn again in the look\'s colours', async () => {
    const inks: string[] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => new Proxy({}, { get: (_t, k) => (k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => undefined), set: (_t, k, v) => { if (k === 'fillStyle') inks.push(v); return true; } }) as never,
    );
    const page = await mount('?control=1&tiles=local&look=white');
    expect(inks.at(-5)).toBe('#007A99');
    await page.send({ verb: 'set_look', look: 'blue' });
    expect(inks.at(-5)).toBe('#00e5ff');
  });
});

describe('an open popup in a look', () => {
  it('is light glass with dark words on a light look, a late answer too, and as it was written on a dark one', async () => {
    const page = await mount('?control=1&tiles=local&look=white');
    const late: Record<string, (answer: unknown) => void> = {};
    vi.stubGlobal('fetch', (input: unknown) => {
      const path = /\/api\/(aircraft|flight-route)\?/.exec(String(input))?.[1];
      return path ? new Promise((answer) => { late[path] = answer; }) : refusingFetch(input);
    });
    page.map.fire('click:fl-commercial', { features: [{ properties: { callsign: 'DLH400', icao24: '3c6444' }, geometry: { type: 'Point', coordinates: [8, 50] } }] });
    const popup: HTMLElement = model.popups.at(-1)!.el;
    const styles = () => [...popup.querySelectorAll('[style]')].map((e) => e.getAttribute('style')).join(' ');
    expect(popup.textContent).toContain('RESOLVING ROUTE');
    expect(styles()).toContain('background:rgba(251,251,249,0.95)');
    // Two answers of the page's own server come after the popup stands, one after the other.
    for (const [path, words] of [['aircraft', 'AIRFRAME NOT IN REGISTRY'], ['flight-route', 'ROUTE UNAVAILABLE']]) {
      late[path]({ ok: false, status: 404 });
      await settle();
      expect(popup.textContent).toContain(words);
      expect(styles(), words).not.toMatch(/12,14,26|#(E8E6E0|5C5A54|B0BEC5|78909C)/);
    }

    await page.send({ verb: 'set_look', look: 'dark' });
    expect(styles()).toContain('background:rgba(12,14,26,0.95)');
    expect(styles()).toContain('color:#5C5A54');
    await page.send({ verb: 'set_look', look: 'wpaper' });
    expect(styles()).toContain('background:rgba(243,240,231,0.95)');
  });
});

describe('set_look under a running map', () => {
  /** The colours the base map paints with now, layer by layer. */
  const colours = (map: InstanceType<typeof model.ModelMap>) =>
    Object.fromEntries(map.layers.filter((l) => l.source?.startsWith?.('bm-') || l.id === 'bm-water').map((l) => [l.id, { ...l.paint }]));

  it('takes the new look\'s colours, and loads nothing, moves nothing and drops no layer', async () => {
    const page = await mount('?control=1&tiles=local&look=blue&ground=%23080a14');
    const [asks, ids, moves] = [[...page.map.asks], page.map.layers.map((l: Spec) => l.id), page.map.camera.length];
    const [ack] = await page.send({ verb: 'set_look', look: 'white', ground: '#f9f5ee' });
    expect(ack).toMatchObject({ ok: true, changed: { look: 'white', ground: '#f9f5ee' } });
    const worn = colours(page.map);
    expect(page.map.sky).toMatchObject({ 'sky-color': '#f9f5ee', 'atmosphere-blend': 0 });
    expect(page.map.asks).toEqual(asks);
    expect(page.map.layers.map((l: Spec) => l.id)).toEqual(ids);
    expect(page.map.camera).toHaveLength(moves);
    expect(page.map.unknown).not.toContain('setStyle');
    expect(model.ModelMap.all).toHaveLength(1);

    // The same colours as a page opened in that look.
    const fresh = await mount('?control=1&tiles=local&look=white&ground=%23f9f5ee');
    expect(worn).toEqual(colours(fresh.map));
  });

  it('puts a look, with its edge, on a page opened without one', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(page.map.getLayer('globe-edge')).toBeUndefined();
    await page.send({ verb: 'set_look', look: 'white', ground: '#f9f5ee' });
    const ids = page.map.layers.map((l: Spec) => l.id);
    expect(ids.indexOf('globe-edge')).toBe(ids.indexOf('bm-country-label') - 1);
    expect(page.map.getPaintProperty('bm-land', 'fill-color')).toBe('#FBFBF9');
    expect(page.map.errors).toEqual([]);
  });

  it('the look worn now holds when the globe comes back from the flat map', async () => {
    const page = await mount('?control=1&tiles=local&look=blue&ground=%23080a14');
    await page.send({ verb: 'set_look', look: 'white', ground: '#f9f5ee' });
    await page.send({ verb: 'set_projection', projection: 'mercator' });
    await page.send({ verb: 'set_projection', projection: 'globe' });
    expect(page.map.sky).toMatchObject({ 'sky-color': '#f9f5ee' });
  });
});

describe('a picture of the running map (picture)', () => {
  it('is of the look that came just before it, and moves nothing and loads nothing', async () => {
    const page = await mount('?control=1&tiles=local&look=blue&ground=%23080a14');
    const [asks, moves] = [[...page.map.asks], page.map.camera.length], taken: unknown[] = [];
    vi.stubGlobal('createImageBitmap', async () => (taken.push(page.map.getPaintProperty('bm-land', 'fill-color')), 'the picture'));
    await page.send({ verb: 'set_look', look: 'white', ground: '#f9f5ee' });
    // A parent that asks in the same breath: the ack at once, and the picture once the map has drawn.
    const source = { postMessage: vi.fn() }, event = new MessageEvent('message', { data: { v: PROTOCOL, id: 'p1', verb: 'picture' }, origin: PARENT });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);
    await settle();
    await page.rerender({});
    expect(taken).toEqual([]);
    await page.send({ verb: 'report_state' });
    page.map.fire('render', {});
    await settle();
    expect(taken).toEqual(['#FBFBF9']);
    // The ack names the verb, the picture does not.
    expect(source.postMessage.mock.calls.map(([data]) => data).filter((data) => !('verb' in data))).toEqual([{ v: PROTOCOL, id: 'p1', picture: 'the picture' }]);
    expect(page.map.asks).toEqual(asks);
    expect(page.map.camera).toHaveLength(moves);
  });
});

describe('a pin with a tag (drop_pin)', () => {
  it('stands as a tag that he can click, and one without a tag stays a dot with its words', async () => {
    const page = await mount('?control=1&tiles=local&look=white&menus=none');
    const onPinPicked = vi.fn();
    const at = { lat: 34.41, lng: -119.69 };
    const tag = { n: 1, name: 'Casa Lirio', price: '$165', note: null, page: true };
    const pins = (...held: Spec[]) => ({ droppedPins: new Map(held.map((pin) => [pin.id, pin])) });
    await page.rerender({ onPinPicked, data: pins({ id: 'plain', ...at, label: 'Here' }, { id: 'his-list-1', ...at, label: '1. Casa Lirio ($165)', tag }) });
    expect(page.map.sources['dropped-pins'].data.features.map((f: Spec) => f.properties)).toEqual([{ id: 'plain', label: 'Here' }]);
    const tags = () => [...document.querySelectorAll<HTMLButtonElement>('.place-tag-box')];
    expect(tags().map((el) => el.getAttribute('aria-label'))).toEqual(['1. Casa Lirio, $165']);
    tags()[0].click();
    expect(onPinPicked).not.toHaveBeenCalled();
    tags()[0].click();
    expect(onPinPicked.mock.calls).toEqual([['his-list-1']]);
    await page.rerender({ data: pins() });
    expect(tags()).toEqual([]);
  });
});

describe('a page without menus (?menus=none)', () => {
  const buttons = () => document.body.querySelectorAll('button').length;
  const sources = () => [...document.body.querySelectorAll('[data-chrome-keep]')].map((e) => e.textContent).filter(Boolean);
  const openPopup = (page: Mounted) => page.map.fire('click:conflict-icons', { features: [{ properties: { name: 'X' }, geometry: { type: 'Point', coordinates: [1, 2] } }], lngLat: { lng: 1, lat: 2 } });

  it('has no button and no close cross, and names the map\'s owner in one line', async () => {
    const page = await mount('?control=1&tiles=local&look=white&menus=none');
    expect(page.ready()).toHaveLength(1);
    expect(buttons()).toBe(0);
    expect(sources()).toEqual(['Natural Earth']);
    openPopup(page);
    expect(model.popups.map((p) => p.closeButton)).toEqual([false]);
  });

  it('shows no sign that nobody asked for', async () => {
    const page = await mount('?control=1&tiles=local&menus=none');
    expect(page.map.getLayoutProperty('conflict-icons', 'visibility')).toBe('none');
  });

  it('with its menus is the page as it was: the zoom buttons, the cross, the signs, no line', async () => {
    const page = await mount('?control=1&tiles=local');
    expect(buttons()).toBeGreaterThan(0);
    expect(sources()).toEqual([]);
    openPopup(page);
    expect(model.popups.map((p) => p.closeButton)).toEqual([true]);
    expect(page.map.getLayoutProperty('conflict-icons', 'visibility')).toBe('visible');
  });
});

describe('a layer that he asks for by its name is drawn', () => {
  // Every layer was read once on Dec 30 2026. These four were ordered, answered with "ok", and showed nothing: the cables and the pictures never, the mountains and the buildings from no view that he comes to by his words.
  const NONE = Object.fromEntries(Object.keys(DEFAULT_ACTIVE_LAYERS).map((id) => [id, false]));
  const CABLE = { type: 'Feature', properties: { name: 'FEA', color: '#97b93c' }, geometry: { type: 'MultiLineString', coordinates: [[[32.5, 29.9], [43.1, 11.6]]] } };
  const CAMERA = { id: 'cam1', name: 'Tower Bridge', lng: -0.075, lat: 51.505, feed_url: 'http://127.0.0.1:5333/cam1.jpg' };
  const inSource = async (page: Mounted, id: string) => ((await (page.map.getSource(id) as Spec).getData()) as Spec).features.length as number;
  const isShown = (page: Mounted, ...ids: string[]) => ids.map((id) => page.map.getLayoutProperty(id, 'visibility'));
  const pictures = () => [...document.body.querySelectorAll('img')].filter((i) => i.getAttribute('src')?.includes('cam1.jpg'));
  /** Until the camera stands still: a town's frame, and the way down to its streets behind it. */
  const flight = () => act(async () => { await vi.advanceTimersByTimeAsync(6000); });
  /** The model draws nothing, so it can not say what is under a point: the one camera is what the map would find there. */
  const seesTheCamera = (page: Mounted) => {
    page.map.zoom = 15;
    (page.map as Spec).queryRenderedFeatures = ({ layers }: Spec) => (layers.includes('cctv-dots') && page.map.getLayoutProperty('cctv-dots', 'visibility') === 'visible'
      ? [{ properties: { id: CAMERA.id, name: CAMERA.name, feed_url: CAMERA.feed_url }, geometry: { type: 'Point', coordinates: [CAMERA.lng, CAMERA.lat] } }] : []);
  };

  it('the undersea cables, under their own name', async () => {
    const page = await mount('?control=1&tiles=local&menus=none');
    await page.rerender({ data: { submarine_cables: [CABLE] }, activeLayers: { ...NONE, cables: true } });
    expect(await inSource(page, 'sdk-links')).toBe(1);
    expect(isShown(page, 'sdk-sea')).toEqual(['visible']);
    await page.rerender({ activeLayers: NONE });
    expect(await inSource(page, 'sdk-links')).toBe(0);
    expect(isShown(page, 'sdk-sea')).toEqual(['none']);
  });

  it('the pictures of the street cameras, with their cameras, and with no button on a page without menus', async () => {
    const page = await mount('?control=1&tiles=local&menus=none&look=white');
    seesTheCamera(page);
    await page.rerender({ data: { cameras: [CAMERA] }, activeLayers: { ...NONE, cctv_previews: true } });
    expect(await inSource(page, 'cctv')).toBe(1);
    expect(isShown(page, 'cctv-dots', 'cctv-label')).toEqual(['visible', 'visible']);
    await act(async () => { page.map.fire('idle', {}); });
    expect(pictures()).toHaveLength(1);
    expect(document.body.querySelectorAll('button')).toHaveLength(0);
    // It wears the look of the page, and it stands on what the page without menus keeps (globals.css).
    const name = document.body.querySelector('figcaption') as HTMLElement;
    expect([name.textContent, name.style.background.toUpperCase()]).toEqual(['Tower Bridge', wearing('white').worn!.ground.toUpperCase()]);
    expect(name.closest('[data-chrome-keep]')).not.toBeNull();
    await page.rerender({ activeLayers: NONE });
    expect(pictures()).toHaveLength(0);
  });

  it('the pictures over a whole land, too, where the page with its menus waits for a street', async () => {
    for (const [menus, wanted] of [['&menus=none', 1], ['', 0]] as const) {
      const page = await mount(`?control=1&tiles=local${menus}`);
      seesTheCamera(page);
      page.map.zoom = 4;
      await page.rerender({ data: { cameras: [CAMERA] }, activeLayers: { ...NONE, cctv: true, cctv_previews: true } });
      await act(async () => { page.map.fire('idle', {}); });
      expect(pictures(), menus).toHaveLength(wanted);
    }
  });

  it('the mountains, on the whole earth, with the credit of their heights', async () => {
    const page = await mount('?control=1&tiles=local&menus=none&look=blue');
    expect(page.map.getSource('bm-relief-dem')).toBeUndefined();
    await page.rerender({ activeLayers: { ...NONE, terrain_elevation: true }, terrainEnabled: true });
    expect(page.map.getZoom()).toBeLessThan(10);
    expect(isShown(page, 'bm-relief')).toEqual(['visible']);
    expect(document.body.textContent).toContain('Tilezen Joerd');
    await page.rerender({ activeLayers: NONE, terrainEnabled: false });
    expect(isShown(page, 'bm-relief')).toEqual(['none']);
    expect(document.body.textContent).not.toContain('Tilezen Joerd');
  });

  it('the power plants, by what each burns, with the credit that their publisher asks for', async () => {
    const page = await mount('?control=1&tiles=local&menus=none&look=blue');
    const data = { power_plants: [{ id: 'WRI1000001', name: 'Belchatow', lat: 51.266, lng: 19.33, fuel: 'coal', capacityMw: 5298, country: 'Poland' }] };
    const { source, circle } = paintIds('power_plants');
    await page.rerender({ data, activeLayers: { ...NONE, power_plants: true } });
    expect([await inSource(page, source), ...isShown(page, circle)]).toEqual([1, 'visible']);
    expect(document.body.textContent).toContain('Power plants: WRI, CC BY 4.0');
    await page.rerender({ activeLayers: NONE });
    expect(document.body.textContent).not.toContain('WRI');
  });

  it('the planes: one of ten from far away, and each of them near by', async () => {
    const page = await mount('?control=1&tiles=local&menus=none');
    const planes = (n: number) => Array.from({ length: n }, (_, i) => ({ lng: i / 100, lat: 51, callsign: `T${i}` }));
    await page.rerender({ data: { commercial_flights: planes(25), private_jets: planes(4), military_flights: planes(3) }, activeLayers: { ...NONE, flights: true, jets: true, military: true } });
    const drawn = async (source: string, zoom: number) => {
      const layer = page.map.getStyle().layers.find((l: Spec) => l.source === source)!, kept = featureFilter(layer.filter, 'planes').filter;
      return ((await (page.map.getSource(source) as Spec).getData()) as Spec).features.filter((f: Spec) => kept({ zoom }, f as never)).length;
    };
    expect([await drawn('flights', 2), await drawn('jets', 2), await drawn('military', 2)]).toEqual([3, 2, 3]);
    expect([await drawn('flights', 5), await drawn('jets', 5), await drawn('military', 5)]).toEqual([25, 4, 3]);
  });

  it('the buildings: the camera goes down to the streets of the town that he named, and it stays over a whole land', async () => {
    const page = await mount('?control=1&menus=none&look=blue');
    page.map.zoom = 4;
    await page.rerender({ activeLayers: { ...NONE, terrain_3d: true } });
    await flight();
    expect(page.map.getZoom()).toBe(4);
    // The brain sends the layer first and the town's frame behind it.
    page.map.zoom = 11;
    await page.rerender({ fitBounds: { bbox: [-0.5, 51.3, 0.3, 51.7], padding: 40, maxZoom: 14, ts: 1 } });
    await flight();
    expect(page.map.getZoom()).toBeGreaterThan(15.5);
    expect(page.map.getPitch()).toBeGreaterThan(40);
    await page.rerender({ activeLayers: NONE });
    await flight();
    expect(page.map.getPitch()).toBe(0);
  });

  it('with its menus the page is as it was: the switch of the pictures alone shows neither them nor a camera', async () => {
    const page = await mount('?control=1&tiles=local');
    seesTheCamera(page);
    await page.rerender({ data: { cameras: [CAMERA] }, activeLayers: { ...NONE, cctv_previews: true } });
    await act(async () => { page.map.fire('idle', {}); });
    expect([isShown(page, 'cctv-dots')[0], pictures().length]).toEqual(['none', 0]);
    await page.rerender({ activeLayers: { ...NONE, cctv: true, cctv_previews: true } });
    await act(async () => { page.map.fire('idle', {}); });
    expect(pictures()).toHaveLength(1);
    expect(document.body.querySelectorAll('figcaption')).toHaveLength(0);
  });
});

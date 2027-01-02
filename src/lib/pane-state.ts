/**
 * THE PANE SAYS WHAT IT IS, IN FULL.
 *
 * The first cut of the view report carried four things: which layers were on,
 * how many rows each held, where the camera was, and what each probe layer was
 * asked. Measured on the rig, that was not enough to stop a model inventing the
 * rest — asked what the globe was showing it described panels, pins and a
 * basemap it had never been told about, because nothing could tell it.
 *
 * So this is the WHOLE interface, and the rule is the same one the door follows:
 * a fact the pane holds is reported, and a fact it does not hold is null rather
 * than guessed. `camera: null` means the map has not settled yet; it does NOT
 * mean the globe is at 0,0.
 *
 * PURE ON PURPOSE. It takes a snapshot and returns a body. React state goes in
 * at the one call site in page.tsx, which means this shape is pinned by tests
 * that never mount a component.
 */

import type { InView } from './in-view';

export interface ProbeSourceState {
  state: string;
  rows?: number;
  detail?: string;
}

export interface PaneSnapshot {
  activeLayers: Record<string, boolean>;
  counts: Record<string, number>;
  layerParams: Record<string, {
    provider: string | null;
    place: string | null;
    bbox: [number, number, number, number] | null;
    country: string | null;
    topic: string | null;
    since: string | null;
  }>;
  probeSources: Record<string, string[]>;
  probeStatus: Record<string, Record<string, ProbeSourceState>>;
  camera: {
    lat: number; lng: number; zoom: number;
    bounds?: { west: number; south: number; east: number; north: number };
  } | null;
  chrome: {
    chromeVisible: boolean;
    showMarkets: boolean;
    showAlerts: boolean;
    showSpaceCam: boolean;
    showScmPanel: boolean;
    showIntel: boolean;
    showDrawing: boolean;
    showDesktopSearch: boolean;
    showDirections: boolean;
    showRemote: boolean;
    showArcGIS: boolean;
    mobilePanel: string | null;
    isFullscreen: boolean;
  };
  view: {
    projection: 'globe' | 'mercator';
    basemap: 'dark' | 'satellite';
    theme: string;
    terrainFocus: number;
    terrainStatus: string;
    /** The look of the app that the globe wears, and the colour that it wears alone; null on the page of its own. */
    look: { name: string; colour?: string } | null;
    /** How many rows of each layer that is on stand in view, and where that was counted (lib/in-view.ts); null before the map has settled once. */
    inView: InView | null;
  };
  shapes: {
    drawn: { id: string; name: string; kind: string }[];
    selected: string | null;
    drawMode: string | null;
  };
  /** Which pin is OPEN. Phase 3 fills this; until then it is always null,
   *  which is honest: nothing can open one yet. */
  selectedFeature: { layer: string; id: string; label: string; lat: number; lng: number } | null;
  activeCamera: { id: string; name: string } | null;
}

export interface PaneReport {
  layers: Record<string, boolean>;
  counts: Record<string, number>;
  asked: Record<string, {
    provider?: string;
    place?: string;
    topic?: string;
    since?: string;
    country?: string;
    bbox?: [number, number, number, number];
    sources?: string[];
  }>;
  /** Per source, per layer: did it answer, come back empty, or fail? A model
   *  shown only `counts: {}` reports "nothing is happening there", which is a
   *  different claim from "the source has no key on this deployment". */
  layerStatus: Record<string, Record<string, ProbeSourceState>>;
  camera: PaneSnapshot['camera'];
  chrome: PaneSnapshot['chrome'];
  view: PaneSnapshot['view'];
  shapes: PaneSnapshot['shapes'];
  selectedFeature: PaneSnapshot['selectedFeature'];
  activeCamera: PaneSnapshot['activeCamera'];
}

export function buildPaneReport(s: PaneSnapshot): PaneReport {
  const asked: PaneReport['asked'] = {};
  const layerIds = new Set([...Object.keys(s.layerParams), ...Object.keys(s.probeSources)]);
  for (const id of layerIds) {
    const p = s.layerParams[id];
    const sources = s.probeSources[id];
    const row = {
      ...(p?.provider ? { provider: p.provider } : {}),
      ...(p?.place ? { place: p.place } : {}),
      ...(p?.topic ? { topic: p.topic } : {}),
      ...(p?.since ? { since: p.since } : {}),
      ...(p?.country ? { country: p.country } : {}),
      ...(p?.bbox ? { bbox: p.bbox } : {}),
      ...(sources?.length ? { sources } : {}),
    };
    // A layer with an empty params object and no ticked source was never asked
    // anything; reporting `{}` would look like a question with no answer.
    if (Object.keys(row).length > 0) asked[id] = row;
  }

  return {
    layers: s.activeLayers,
    counts: s.counts,
    asked,
    layerStatus: s.probeStatus,
    camera: s.camera,
    chrome: s.chrome,
    view: s.view,
    shapes: s.shapes,
    selectedFeature: s.selectedFeature,
    activeCamera: s.activeCamera,
  };
}

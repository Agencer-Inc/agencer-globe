'use client';

import { memo, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Plane, Satellite, Sun, AlertTriangle, Camera,
  CloudLightning, Ship, Network, Database, Ghost,
  Flame, Tv, Radio, Mountain, Anchor, Megaphone, SlidersHorizontal
} from 'lucide-react';
import StyleStudio from './StyleStudio';
import { TERRAIN_MIN_ZOOM, type TerrainStatus } from '@/lib/map-terrain';
import { EMPTY_PARAMS, type LayerParams, type ProbeSourceStatus } from '@/lib/probe/params';

/** One row of GET /api/earth/lookup, which is where this list comes from. */
interface ProbeProviderOption {
  id: string;
  geoTier: string;
  keyless: boolean;
  credentialPresent: boolean;
  credentialEnv: string | null;
  capability: { bbox: boolean; country: boolean; needsTopic: boolean };
}

/**
 * The source picker and place box under a parameterised layer.
 *
 * COMMITTED ON SUBMIT, NEVER ON KEYSTROKE. Every commit is a question, and for
 * a metered provider a question is a paid call — typing "Paris" one letter at a
 * time would be five of them. So the fields hold a local draft and only write
 * up when the user presses Enter or the button, which is also why it is a form.
 *
 * WHY THE SOURCE IS A CHOICE AT ALL. Both front ends used to hardcode `gdelt`:
 * the catalogue row named it and the tool description told the model to use it
 * "unless told otherwise", with nothing anywhere to tell it otherwise. Six
 * providers were wired, keyed and unreachable — and the one that could be
 * reached was the one that was timing out.
 */
function ProbeScopeBox({
  layerKey,
  params,
  setLayerParams,
  sources,
  setProbeSources,
  status,
}: {
  layerKey: string;
  params?: LayerParams;
  setLayerParams: React.Dispatch<React.SetStateAction<Record<string, LayerParams>>>;
  /** The source ids currently switched on for this layer. */
  sources: string[];
  setProbeSources: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
  /** What each source said when it was last asked. */
  status: Record<string, ProbeSourceStatus>;
}) {
  const committed = params ?? EMPTY_PARAMS;
  const [place, setPlace] = useState(committed.place ?? '');
  const [topic, setTopic] = useState(committed.topic ?? '');
  const [options, setOptions] = useState<ProbeProviderOption[] | null>(null);

  /* Ticking a source IS the request to fetch it; there is no second "go".
     A place or a topic still needs the button below, because typing one letter
     at a time would otherwise be one paid call per keystroke. */
  const toggleSource = (id: string) =>
    setProbeSources(prev => {
      const on = prev[layerKey] ?? [];
      return {
        ...prev,
        [layerKey]: on.includes(id) ? on.filter(p => p !== id) : [...on, id],
      };
    });

  /* WHICH UPSTREAMS EXIST IS THE SERVER'S ANSWER, NOT A LIST TYPED HERE.
     GET /api/earth/lookup enumerates every provider with its capability and
     whether its key is present, and spends nothing doing so. A hard-coded list
     in this file would offer a provider this deployment cannot call and turn a
     named refusal into a layer that silently stays empty. */
  useEffect(() => {
    let alive = true;
    fetch('/api/earth/lookup')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (!alive || !d?.providers) return;
        setOptions(d.providers as ProbeProviderOption[]);
      })
      .catch(() => { /* the select falls back to the catalogue default */ });
    return () => { alive = false; };
  }, []);

  /* The scope applies to every source that is on. Narrowing is a NEW question
     for each of them, so it re-asks them all — which is why it waits for a
     deliberate submit rather than firing per keystroke. */
  const commit = (e: React.FormEvent) => {
    e.preventDefault();
    setLayerParams(prev => ({
      ...prev,
      [layerKey]: {
        ...EMPTY_PARAMS,
        place: place.trim() || null,
        topic: topic.trim() || null,
      },
    }));
  };

  const dirty = (place.trim() || null) !== committed.place
    || (topic.trim() || null) !== committed.topic;

  /** Has an area actually been committed? Scoped sources need one to say anything. */
  const scoped = Boolean(committed.place || committed.country || committed.bbox);

  return (
    <form onSubmit={commit} className="pl-[22px] pr-1 pb-2 flex flex-col gap-1">
      {/* ── THE SOURCES, ONE SWITCH EACH ──
          Not a dropdown: these are not alternatives. Each is a separate feed
          with its own key, its own quota and its own idea of where a story is,
          and the way to find out which of them actually answers is to turn them
          on one at a time and watch the map. Every one starts OFF, because
          eight vendors dialled on first paint is eight allowances spent before
          anybody has seen a pin. */}
      <div className="flex flex-col gap-[2px]">
        <span className="text-[8px] font-mono uppercase tracking-wider text-white/30">
          Sources — world news, one call each
        </span>
        {options === null && (
          <span className="text-[9px] font-mono text-white/30">loading sources…</span>
        )}
        {options?.map(o => {
          const on = sources.includes(o.id);
          const hasKey = o.keyless || o.credentialPresent;

          /* A SCOPED SOURCE CANNOT ANSWER "THE WORLD".
             It never says where a story happened, only which area it concerns,
             so its answer is one marker for the area asked about — and with no
             area asked about there is nowhere to put it. Measured live:
             worldnews, newsdata and currents each return rows to a global ask
             and every row comes back unplaced. Flagged so that is expected
             rather than discovered, and the row below reports it after the fact
             in the vendor's own numbers. */
          const needsPlace = o.geoTier === 'scoped' && !scoped;
          // serper and newscatcher refuse a topicless call outright.
          const needsTopic = o.capability.needsTopic && !(committed.topic ?? '').trim();

          /* A WARNING, NEVER A LOCK. These say what a source is likely to do
             before it is asked — but every one of them is a prediction, and the
             point of this list is to find out. A source with no key refuses by
             name and costs nothing; a scoped one returns rows and places none.
             Both are results worth seeing, and a disabled switch hides them. So
             the hint is shown and the switch stays live. */
          const hint = !hasKey ? 'no key' : needsPlace ? 'needs a place' : needsTopic ? 'needs a topic' : '';
          const st = status[o.id];
          return (
            <div key={o.id} className="flex flex-col">
              <button
                type="button"
                onClick={() => toggleSource(o.id)}
                title={
                  !hasKey
                    ? `${o.id} needs ${o.credentialEnv} in .env — switch it on anyway to see the refusal`
                    : needsPlace
                      ? `${o.id} filters by an area and never says where a story happened — with no place it returns rows and places none of them`
                      : needsTopic
                        ? `${o.id} refuses a call with no topic`
                        : `${o.id} — ${o.geoTier === 'scoped' ? 'one marker for the area, stories inside' : 'a pin per row'}`
                }
                className={`flex items-center gap-1.5 px-1 py-[2px] rounded text-[9px] font-mono text-left transition-colors ${
                  on ? 'text-cyan-300 bg-cyan-400/10' : 'text-white/55 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className={`w-2 h-2 shrink-0 rounded-[2px] border ${
                  on ? 'bg-cyan-400 border-cyan-300' : 'border-white/25'
                }`} />
                <span className="truncate">{o.id}</span>
                {o.keyless && <span className="text-white/25 shrink-0">free</span>}
                {/* The prediction, before it is asked. */}
                {!on && hint && <span className="text-amber-300/40 shrink-0">{hint}</span>}
                {on && st?.state === 'loading' && <span className="text-white/35 shrink-0">asking…</span>}
                {/* Rows RETURNED and rows DRAWN, because for a scoped source
                    they differ by design and one number alone makes "this API
                    is broken" and "this API never says where" look the same. */}
                {on && st?.state === 'ok' && (
                  <span className={st.drawn > 0 ? 'text-cyan-300/70 shrink-0' : 'text-amber-300/60 shrink-0'}>
                    {st.drawn}/{st.rows} drawn
                  </span>
                )}
                {on && st?.state === 'error' && (
                  <span className="text-red-400/70 shrink-0">{st.refusal}</span>
                )}
              </button>
              {/* The vendor's own words, on the row that asked for them. This is
                  the result of the test, and burying it in a console is the
                  difference between a source that refused and a quiet world. */}
              {on && st?.state === 'error' && (
                <span className="pl-[14px] pr-1 text-[8px] font-mono text-red-300/50 leading-snug break-words">
                  {st.status ? `${st.status} — ` : ''}{st.detail}
                </span>
              )}
              {on && st?.state === 'ok' && st.rows > 0 && st.drawn === 0 && (
                <span className="pl-[14px] pr-1 text-[8px] font-mono text-amber-300/50 leading-snug">
                  answered with {st.rows} row{st.rows === 1 ? '' : 's'} and placed none: it says which area a story
                  concerns, never where it happened. Name a place to get one marker for that area.
                </span>
              )}
            </div>
          );
        })}
      </div>
      <input
        value={place}
        onChange={e => setPlace(e.target.value)}
        placeholder="place — e.g. paris"
        aria-label="Place to ask about"
        className="w-full bg-white/[0.04] border border-white/10 rounded px-2 py-1 text-[10px] font-mono text-white/80 placeholder:text-white/25 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
      />
      <input
        value={topic}
        onChange={e => setTopic(e.target.value)}
        placeholder="topic (optional)"
        aria-label="Topic to ask about"
        className="w-full bg-white/[0.04] border border-white/10 rounded px-2 py-1 text-[10px] font-mono text-white/80 placeholder:text-white/25 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
      />
      <button
        type="submit"
        disabled={!dirty || sources.length === 0}
        className="self-start px-2 py-0.5 rounded text-[9px] font-mono uppercase tracking-wider border border-white/10 text-white/60 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-white/60 transition-colors"
      >
        {committed.place || committed.topic ? 'Narrow again' : 'Narrow'}
      </button>
      {/* Narrowing costs one call PER source that is on, so the number is said
          rather than left to be discovered on a bill. */}
      {sources.length > 0 && (
        <span className="text-[8px] font-mono text-white/25 leading-snug">
          {sources.length} source{sources.length === 1 ? '' : 's'} on — narrowing re-asks {sources.length === 1 ? 'it' : 'each of them'}.
        </span>
      )}
      {/* The five hand-typed boxes are the whole geography this server has, and
          a miss refuses by name rather than guessing a nearest match. Saying so
          here beats letting someone discover it as an empty layer. Leave the
          place empty for world news, which is what the sources above pull. */}
      <span className="text-[8px] font-mono text-white/25 leading-snug">
        Empty place = the whole world. Named places: paris, tokyo, japan, ankara, istanbul — anything else is refused rather than guessed.
      </span>
    </form>
  );
}

interface LayerPanelProps {
  data: any;
  activeLayers: any;
  setActiveLayers: React.Dispatch<React.SetStateAction<any>>;
  /** What each parameterised layer has been asked about. Kept apart from
   *  activeLayers, which is the control door's vocabulary and stays booleans. */
  layerParams?: Record<string, LayerParams>;
  setLayerParams?: React.Dispatch<React.SetStateAction<Record<string, LayerParams>>>;
  /** Which sources each parameterised layer is pulling from. Empty by default,
   *  deliberately: every one of them is metered. */
  probeSources?: Record<string, string[]>;
  setProbeSources?: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
  /** Per layer, per source: what it answered. Rendered on the source's row. */
  probeStatus?: Record<string, Record<string, ProbeSourceStatus>>;
  isMobile?: boolean;
  theme?: 'core' | 'ghost';
  setTheme?: (theme: 'core' | 'ghost') => void;
  /** Server-side capabilities, e.g. { cloudflare: true }. Layers declaring a
   *  `requires` key stay hidden until the matching capability is present. */
  capabilities?: Record<string, boolean>;
  terrainStatus?: TerrainStatus;
  onTerrainRetry?: () => void;
  onTerrainFocus?: () => void;
  on3DModeSelected?: () => void;
}

interface LayerDef {
  key: string;
  label: string;
  dataKey: string;
  description?: string;
  /** Reads a bucket out of data.category_counts instead of a top-level array. */
  catKey?: string;
  /** Capability that must be configured server-side for this layer to appear. */
  requires?: string;
  /** Key of the layer this one modifies. Renders indented beneath it, and reads
   *  as inert while that parent is off — it has nothing to act on. */
  parent?: string;
  /** Parameterised: renders a place box beneath the toggle. The layer fetches
   *  nothing until that box is filled in, so switching it on costs nothing. */
  probe?: boolean;
}

interface LayerGroupDef {
  label: string;
  fullLabel: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  layers: LayerDef[];
}

const LAYER_GROUPS: LayerGroupDef[] = [
  {
    label: 'SDK',
    fullLabel: 'INTEL SDK',
    icon: Network,
    layers: [
      { key: 'sdk_sea', label: 'Maritime Lines', dataKey: 'sdk_entities' },
    ],
  },
  {
    label: 'AVIATION',
    fullLabel: 'AVIATION',
    icon: Plane,
    layers: [
      { key: 'flights', label: 'Commercial', dataKey: 'commercial_flights' },
      { key: 'private', label: 'Private', dataKey: 'private_flights' },
      { key: 'jets', label: 'Private Jets', dataKey: 'private_jets' },
      { key: 'military', label: 'Military', dataKey: 'military_flights' },
    ],
  },
  {
    label: 'MARITIME',
    fullLabel: 'MARITIME',
    icon: Ship,
    layers: [
      { key: 'maritime', label: 'Maritime / Naval', dataKey: 'maritime_ships,maritime_ports,maritime_chokepoints' },
    ],
  },
  {
    label: 'SPACE',
    fullLabel: 'SPACE TRACKING',
    icon: Satellite,
    layers: [
      { key: 'satellites', label: 'All Satellites', dataKey: 'satellites' },
      { key: 'sat_comms', label: 'Starlink / Comms', dataKey: 'satellites', catKey: 'comms' },
      { key: 'sat_military', label: 'Military / Intel', dataKey: 'satellites', catKey: 'military' },
      { key: 'sat_navigation', label: 'GPS / Navigation', dataKey: 'satellites', catKey: 'navigation' },
      { key: 'sat_earth', label: 'Earth Observation', dataKey: 'satellites', catKey: 'earth_obs' },
      { key: 'sat_science', label: 'Stations / Telescopes', dataKey: 'satellites', catKey: 'science' },
    ],
  },
  {
    label: 'SURVEIL',
    fullLabel: 'SURVEILLANCE',
    icon: Camera,
    layers: [
      { key: 'cctv', label: 'CCTV Cameras', dataKey: 'cameras' },
      { key: 'cctv_previews', label: 'Live Previews', dataKey: '', parent: 'cctv' },
      { key: 'live_news', label: 'Live News Feeds', dataKey: 'live_feeds' },
    ],
  },
  {
    label: 'HAZARD',
    fullLabel: 'NATURAL HAZARDS',
    icon: CloudLightning,
    layers: [
      { key: 'earthquakes', label: 'Earthquakes', dataKey: 'earthquakes' },
      { key: 'fires', label: 'Active Fires', dataKey: 'fires' },
      { key: 'weather', label: 'Severe Weather', dataKey: 'weather_events' },
      {
        key: 'nasa_events', label: 'NASA Natural Events', dataKey: 'nasa_events',
        description: 'Named incidents with their own records — storms, ice, floods, fires.',
      },
    ],
  },
  {
    label: 'THREAT',
    fullLabel: 'THREATS & INTEL',
    icon: AlertTriangle,
    layers: [
      { key: 'infrastructure', label: 'Nuclear Facilities', dataKey: 'infrastructure' },
      { key: 'global_incidents', label: 'Global Incidents', dataKey: 'gdelt' },
      { key: 'gdelt_events', label: 'GDELT Events', dataKey: 'gdelt_events' },
      {
        /* Called NEWS, because that is what somebody looking for it is looking
           for. It was "Ask About A Place", which describes the mechanism and
           hides the subject: the operator holding eight news API keys read the
           whole panel and reported there was no news layer at all. */
        key: 'news_probe', label: 'News (8 sources)', dataKey: 'news_probe', probe: true,
        description: 'Switch it on, then pick sources below. Nothing is fetched until you do.',
      },
    ],
  },
  {
    label: 'NETWORK',
    fullLabel: 'NETWORK INTEL',
    icon: Network,
    layers: [
      { key: 'malware', label: 'Live Malware', dataKey: 'malware_threats' },
      { key: 'cyber_attacks', label: 'Live Attacks', dataKey: 'cyber_attacks' },
    ],
  },
  {
    label: 'NETINTEL',
    fullLabel: 'NET & EVENT INTEL',
    icon: Megaphone,
    layers: [
      { key: 'cf_outages', label: 'Internet Outages', dataKey: 'cf_outages', requires: 'cloudflare' },
      { key: 'cf_attacks', label: 'Attack Origins', dataKey: 'cf_attack_origins', requires: 'cloudflare' },
    ],
  },
  {
    label: 'DISPLAY',
    fullLabel: 'DISPLAY',
    icon: Sun,
    layers: [
      { key: 'day_night', label: 'Day / Night Cycle', dataKey: '' },
      { key: 'terrain_3d', label: '3D Buildings', description: 'City detail · zoom 14.5+', dataKey: '' },
      { key: 'terrain_elevation', label: '3D Terrain', description: 'Mountains · zoom 10+', dataKey: '' },
    ],
  },
];

/* ── Minimal Toggle Switch ── */
/**
 * Presentational only. The row around it is the button, and a button inside a
 * button is invalid HTML — the browser reparents it, which breaks hydration and
 * silently drops the click handler on the inner control.
 */
function ToggleSwitch({ active }: { active: boolean }) {
  return (
    <span
      role="presentation"
      className="relative flex-shrink-0 block"
      style={{ width: 28, height: 14 }}
    >
      <div
        className="absolute inset-0 rounded-full transition-all duration-300"
        style={{
          background: active ? 'rgba(255,255,255,0.2)' : 'transparent',
          border: active ? '1px solid rgba(255,255,255,0.35)' : '1px solid rgba(255,255,255,0.12)',
          boxShadow: active ? '0 0 8px rgba(255,255,255,0.1)' : 'none',
        }}
      />
      <motion.div
        className="absolute top-[2px] rounded-full"
        style={{
          width: 10,
          height: 10,
          background: active ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.2)',
          boxShadow: active ? '0 0 6px rgba(255,255,255,0.4)' : 'none',
        }}
        animate={{ left: active ? 16 : 2 }}
        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
      />
    </span>
  );
}

/**
 * The elbow that ties a sub-layer row to the layer above it. Indentation alone
 * reads as a typo at this size; the line is what says "this belongs to that".
 */
function SubLayerStem() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute left-[6px] top-0 h-1/2 w-[8px] rounded-bl-[3px] border-b border-l border-white/[0.14]"
    />
  );
}

function LayerPanel({ data, activeLayers, setActiveLayers, layerParams, setLayerParams, probeSources, setProbeSources, probeStatus, isMobile, theme = 'core', setTheme, capabilities = {}, terrainStatus = 'idle', onTerrainRetry, onTerrainFocus, on3DModeSelected }: LayerPanelProps) {
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  /**
   * A pinned group stays open when the pointer leaves. Hover-only flyouts are
   * fine to glance at and impossible to work in — reaching for a toggle at the
   * far edge closes the thing you were reaching for.
   */
  const [pinnedGroup, setPinnedGroup] = useState<string | null>(null);
  const [studioOpen, setStudioOpen] = useState(false);

  useEffect(() => {
    if (!pinnedGroup) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPinnedGroup(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pinnedGroup]);

  const toggle = (key: string) => {
    if ((key === 'terrain_elevation' || key === 'terrain_3d') && !activeLayers[key]) on3DModeSelected?.();
    setActiveLayers((prev: any) => ({ ...prev, [key]: !prev[key] }));
  };
  const terrainDetails = activeLayers.terrain_elevation ? (
    <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-[10px] text-white/60">
      <p role="status">{terrainStatus === 'idle' ? `Terrain at zoom ${TERRAIN_MIN_ZOOM}+ · zoom in` : terrainStatus === 'waiting' ? 'Terrain starts when you stop moving' : terrainStatus === 'loading' ? 'Loading nearby terrain…' : terrainStatus === 'error' ? 'Terrain unavailable; the map is still usable.' : 'Terrain on'}</p>
      {terrainStatus === 'idle' && <button type="button" onClick={onTerrainFocus} className="mt-2 min-h-8 rounded border border-white/15 px-2 text-[var(--gold-primary)] hover:bg-white/10">Zoom to terrain</button>}
      {terrainStatus === 'error' && <button type="button" onClick={onTerrainRetry} className="mt-2 min-h-8 rounded border border-white/15 px-2 text-[var(--gold-primary)] hover:bg-white/10">Retry terrain</button>}
      <p className="mt-2 text-white/35">Nearby detail only · cached tiles</p>
      <a className="mt-1 inline-block underline underline-offset-2" href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener noreferrer">Terrain credits</a>
    </div>
  ) : null;

  /** Switch a whole group at once — off if any are on, otherwise all on. */
  const toggleGroup = (layers: LayerDef[]) => {
    const anyOn = layers.some(l => activeLayers[l.key]);
    if (!anyOn && layers.some(l => l.key === 'terrain_elevation' || l.key === 'terrain_3d')) on3DModeSelected?.();
    setActiveLayers((prev: any) => {
      const next = { ...prev };
      for (const l of layers) next[l.key] = !anyOn;
      return next;
    });
  };

  /* Drop layers whose backing capability is not configured, then drop any group
     left with nothing to show. */
  const visibleGroups = LAYER_GROUPS.map(g => ({
    ...g,
    layers: g.layers.filter(l => !l.requires || capabilities[l.requires]),
  })).filter(g => g.layers.length > 0);

  const getCount = (dk: string, catKey?: string): number | null => {
    if (!dk) return null;
    if (catKey && data.category_counts) {
      return data.category_counts[catKey] || 0;
    }
    let total = 0;
    let found = false;
    for (const k of dk.split(',')) {
      if (data[k] && Array.isArray(data[k])) {
        total += data[k].length;
        found = true;
      }
    }
    return found ? total : null;
  };

  /* ── MOBILE ── */
  if (isMobile) {
    return (
      <div className="flex flex-col gap-5 py-2">
        {visibleGroups.map((group) => (
          <div key={group.label} className="flex flex-col gap-2">
            <div className="text-[10px] font-mono tracking-[0.2em] uppercase text-white/30 border-b border-white/[0.06] pb-1.5">
              {group.fullLabel}
            </div>
            <div className="flex flex-col gap-1">
              {group.layers.map((layer) => {
                const isLayerActive = activeLayers[layer.key];
                const count = getCount(layer.dataKey, layer.catKey);
                const dormant = !!layer.parent && !activeLayers[layer.parent];
                return (
                  <button
                    key={layer.key}
                    onClick={() => toggle(layer.key)}
                    aria-pressed={!!isLayerActive}
                    aria-label={layer.label}
                    className={`relative w-full flex items-center gap-3 py-2 rounded-md text-left hover:bg-white/[0.04] transition-colors ${layer.parent ? 'pl-[22px] pr-1' : 'px-1'} ${dormant ? 'opacity-40' : ''}`}
                  >
                    {layer.parent && <SubLayerStem />}
                    <ToggleSwitch active={!!isLayerActive} />
                    <span className={`text-[11px] font-mono uppercase tracking-wider flex-1 transition-colors ${isLayerActive ? 'text-white/80' : 'text-white/40'}`}>
                      {layer.label}
                      {layer.description && <span className="block mt-0.5 text-[9px] normal-case tracking-normal text-white/35">{layer.description}</span>}
                    </span>
                    {count !== null && (
                      <span className="text-[10px] font-mono tabular-nums text-white/25">
                        {count.toLocaleString()}
                      </span>
                    )}
                  </button>
                );
              })}
              {group.label === 'DISPLAY' && terrainDetails}
            </div>
          </div>
        ))}

        {/* MOBILE STYLE STUDIO */}
        <div className="flex items-center justify-between mt-2 pt-3 border-t border-white/[0.06] px-1">
          <span className="text-[10px] font-mono tracking-[0.2em] text-white/25 uppercase">Style Studio</span>
          <button
            onClick={() => setStudioOpen(o => !o)}
            aria-pressed={studioOpen}
            className="w-8 h-8 rounded-full flex items-center justify-center transition-all"
            style={{
              background: studioOpen ? 'var(--hover-accent)' : 'transparent',
              boxShadow: studioOpen ? '0 0 12px var(--gold-glow)' : 'none',
            }}
          >
            <SlidersHorizontal className="w-4 h-4" style={{ color: studioOpen ? 'var(--gold-primary)' : 'rgba(255,255,255,0.25)' }} />
          </button>
        </div>
        <AnimatePresence>
          {studioOpen && <StyleStudio isMobile onClose={() => setStudioOpen(false)} />}
        </AnimatePresence>

        {/* MOBILE GHOST TOGGLE */}
        {setTheme && (
          <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] px-1">
            <span className="text-[10px] font-mono tracking-[0.2em] text-white/25 uppercase">Ghost Protocol</span>
            <button
              onClick={() => setTheme(theme === 'core' ? 'ghost' : 'core')}
              className="w-8 h-8 rounded-full flex items-center justify-center transition-all"
              style={{
                background: theme === 'ghost' ? 'rgba(179, 136, 255, 0.15)' : 'transparent',
                boxShadow: theme === 'ghost' ? '0 0 12px rgba(179, 136, 255, 0.3)' : 'none',
              }}
            >
              <Ghost className="w-4 h-4" style={{ color: theme === 'ghost' ? '#B388FF' : 'rgba(255,255,255,0.25)' }} />
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ── DESKTOP ── */
  return (
    <motion.div
      initial={{ x: -60, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ type: 'spring', damping: 30, stiffness: 200, delay: 2.8 }}
      className="absolute top-0 left-0 h-full w-[48px] flex flex-col items-center pt-24 pb-6 z-50 pointer-events-auto"
      style={{
        background: 'rgba(0,0,0,0.15)',
        backdropFilter: 'blur(24px) saturate(1.2)',
        WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
      }}
    >
      <div className="flex-1 flex flex-col items-center gap-1">
        {visibleGroups.map((group) => {
          /* Sub-layers modify a parent rather than draw anything of their own,
             so they do not count towards the rail's reading. */
          const counted = group.layers.filter(l => !l.parent);
          const groupActive = counted.some(l => activeLayers[l.key]);
          const isHovered = hoveredGroup === group.label;
          const Icon = group.icon;

          const activeCount = counted.filter(l => activeLayers[l.key]).length;
          const isPinned = pinnedGroup === group.label;
          const isOpen = isHovered || isPinned;

          return (
            <div
              key={group.label}
              className="relative flex items-center justify-center"
              onMouseEnter={() => setHoveredGroup(group.label)}
              onMouseLeave={() => setHoveredGroup(null)}
            >
              {/* A real button, not a div: this is keyboard reachable, focusable
                  and announced. Clicking pins the flyout open so it can be
                  worked in rather than only glanced at. */}
              <button
                onClick={() => setPinnedGroup(isPinned ? null : group.label)}
                aria-expanded={isOpen}
                aria-label={`${group.fullLabel}${activeCount ? ` — ${activeCount} active` : ''}`}
                title={group.fullLabel}
                className="relative w-10 h-10 flex items-center justify-center cursor-pointer rounded-lg transition-all duration-300 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                style={{
                  background: isPinned
                    ? 'rgba(255,255,255,0.10)'
                    : isHovered ? 'rgba(255,255,255,0.05)' : 'transparent',
                }}
              >
                <Icon
                  className="transition-all duration-300"
                  style={{
                    width: 16,
                    height: 16,
                    color: groupActive
                      ? 'rgba(255,255,255,0.75)'
                      : isOpen
                        ? 'rgba(255,255,255,0.45)'
                        : 'rgba(255,255,255,0.22)',
                    filter: groupActive ? 'drop-shadow(0 0 4px rgba(255,255,255,0.3))' : 'none',
                  }}
                />

                {/* How many layers in this group are live. Without it the rail
                    gives no reading at all until each icon is hovered in turn. */}
                {activeCount > 0 && (
                  <span
                    className="absolute top-1 right-1 min-w-[13px] h-[13px] px-[3px] rounded-full flex items-center justify-center text-[9px] font-mono tabular-nums leading-none"
                    style={{
                      background: 'rgba(0,229,255,0.9)',
                      color: '#04040A',
                      boxShadow: '0 0 6px rgba(0,229,255,0.5)',
                    }}
                  >
                    {activeCount}
                  </span>
                )}
              </button>

              {/* Flyout (LEFT side) */}
              <AnimatePresence>
                {isOpen && (
                  <motion.div
                    initial={{ opacity: 0, x: -8, filter: 'blur(4px)' }}
                    animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                    exit={{ opacity: 0, x: -4, filter: 'blur(2px)' }}
                    transition={{ duration: 0.18, ease: 'easeOut' }}
                    className="absolute left-[52px] top-1/2 -translate-y-1/2 min-w-[220px] rounded-xl p-3 z-[100] pointer-events-auto"
                    style={{
                      background: 'rgba(0,0,0,0.6)',
                      backdropFilter: 'blur(40px) saturate(1.5)',
                      WebkitBackdropFilter: 'blur(40px) saturate(1.5)',
                      border: '1px solid rgba(255,255,255,0.06)',
                      boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
                    }}
                  >
                    <div className="flex items-center gap-2 mb-2.5 pb-1.5 border-b border-white/[0.04]">
                      <span className="text-[10px] font-mono tracking-[0.2em] uppercase text-white/35 flex-1">
                        {group.fullLabel}
                      </span>
                      {/* Switching eight satellite layers one at a time is the
                          kind of thing that makes a panel feel unfinished. */}
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleGroup(group.layers); }}
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono tracking-wider text-white/40 hover:text-white hover:bg-white/10 transition-colors"
                      >
                        {activeCount > 0 ? 'NONE' : 'ALL'}
                      </button>
                      {isPinned && (
                        <button
                          onClick={(e) => { e.stopPropagation(); setPinnedGroup(null); }}
                          aria-label="Close"
                          className="px-1.5 py-0.5 rounded text-[10px] font-mono text-white/40 hover:text-white hover:bg-white/10 transition-colors"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col gap-0.5">
                      {group.layers.map((layer) => {
                        const isLayerActive = activeLayers[layer.key];
                        const count = getCount(layer.dataKey, layer.catKey);
                        const dormant = !!layer.parent && !activeLayers[layer.parent];

                        return (
                          <div key={layer.key} className="flex flex-col">
                          <button
                            onClick={() => toggle(layer.key)}
                            aria-pressed={!!isLayerActive}
                            aria-label={layer.label}
                            title={dormant ? 'Turn the layer above on to use this' : undefined}
                            className={`relative w-full flex items-center gap-3 py-1.5 rounded-md hover:bg-white/[0.05] transition-colors cursor-pointer text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${layer.parent ? 'pl-[22px] pr-1' : 'px-1'} ${dormant ? 'opacity-40' : ''}`}
                          >
                            {layer.parent && <SubLayerStem />}
                            <ToggleSwitch active={!!isLayerActive} />
                            <span className={`text-[11px] font-mono uppercase tracking-wider flex-1 transition-colors duration-200 ${isLayerActive ? 'text-white/70' : 'text-white/35'}`}>
                              {layer.label}
                              {layer.description && <span className="block mt-0.5 text-[9px] normal-case tracking-normal text-white/35">{layer.description}</span>}
                            </span>
                            {count !== null && (
                              <span className={`text-[10px] font-mono tabular-nums transition-colors ${isLayerActive ? 'text-white/45' : 'text-white/20'}`}>
                                {count.toLocaleString()}
                              </span>
                            )}
                          </button>
                          {/* Outside the button, not inside it: a text field
                              nested in a button cannot be typed into. */}
                          {layer.probe && isLayerActive && setLayerParams && setProbeSources && (
                            <ProbeScopeBox
                              layerKey={layer.key}
                              params={layerParams?.[layer.key]}
                              setLayerParams={setLayerParams}
                              sources={probeSources?.[layer.key] ?? []}
                              setProbeSources={setProbeSources}
                              status={probeStatus?.[layer.key] ?? {}}
                            />
                          )}
                          </div>
                        );
                      })}
                      {group.label === 'DISPLAY' && terrainDetails}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      {/* Subtle separator */}
      <div className="w-5 h-px bg-white/[0.06] my-2" />

      {/* Style Studio */}
      <button
        onClick={() => setStudioOpen(o => !o)}
        aria-pressed={studioOpen}
        className="w-10 h-10 flex items-center justify-center rounded-lg transition-all duration-500 cursor-pointer"
        style={{ background: studioOpen ? 'var(--hover-accent)' : 'transparent' }}
        title="Style Studio"
      >
        <SlidersHorizontal
          className="transition-all duration-500"
          style={{
            width: 15,
            height: 15,
            color: studioOpen ? 'var(--gold-primary)' : 'rgba(255,255,255,0.15)',
            filter: studioOpen ? 'drop-shadow(0 0 6px var(--gold-glow))' : 'none',
          }}
        />
      </button>
      <AnimatePresence>
        {studioOpen && <StyleStudio onClose={() => setStudioOpen(false)} />}
      </AnimatePresence>

      {/* Ghost Protocol Toggle */}
      {setTheme && (
        <button
          onClick={() => setTheme(theme === 'core' ? 'ghost' : 'core')}
          className="w-10 h-10 flex items-center justify-center rounded-lg transition-all duration-500 cursor-pointer"
          style={{
            background: theme === 'ghost' ? 'rgba(179, 136, 255, 0.1)' : 'transparent',
          }}
          title="Ghost Protocol"
        >
          <Ghost
            className="transition-all duration-500"
            style={{
              width: 15,
              height: 15,
              color: theme === 'ghost' ? '#B388FF' : 'rgba(255,255,255,0.15)',
              filter: theme === 'ghost' ? 'drop-shadow(0 0 6px rgba(179, 136, 255, 0.5))' : 'none',
            }}
          />
        </button>
      )}
    </motion.div>
  );
}

export default memo(LayerPanel);

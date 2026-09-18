/**
 * OSIRIS probe — the answer cache.
 *
 * THIS FILE EXISTS BECAUSE OF ONE RULE, AND THE RULE IS THE WHOLE POINT.
 *
 * sourceCache.cachedSource looks like an exact fit for this and is a trap on
 * this path. Two lines of it:
 *
 *   sourceCache.ts:70   a warm hit requires entry.data.length > 0
 *   sourceCache.ts:76   an empty result is treated as a FAILED refresh
 *
 * Both are correct where that file is used. A camera index or a global flight
 * feed should never legitimately be empty, so empty means the upstream broke
 * and keeping the last good rows is right.
 *
 * Here the same rule is catastrophic. "No news in Krakow in the last hour" is a
 * TRUE ANSWER, not a failure. Under cachedSource a true-empty answer is never
 * stored, so the next identical question misses the cache and spends another
 * call — and the question most likely to be asked repeatedly while somebody is
 * testing is exactly the one that returns nothing. On a free tier that is how a
 * day's quota disappears into a result that was correct the first time.
 *
 * So: empty answers are cached, with the same TTL as any other. Everything else
 * here — in-flight dedup, LRU eviction that never drops a request in progress,
 * living in the process singleton — is copied in behaviour from sourceCache
 * deliberately, because those parts of it are right and a second convention for
 * them would be a second thing to learn.
 *
 * Dedup matters more here than it does there: the pane and the brain can ask
 * the same question in the same instant, and that must cost one call.
 */

import { processSingleton } from '../process-singleton';
import type { ProbeItem } from './types';

export interface ProbeCacheEntry {
  items: ProbeItem[];
  fetchedAt: number;
  expiresAt: number;
}

interface Slot {
  entry: ProbeCacheEntry | null;
  inflight: Promise<ProbeCacheEntry> | null;
}

interface Store {
  slots: Map<string, Slot>;
  hits: number;
  misses: number;
}

const store = processSingleton<Store>('probe.cache', () => ({
  slots: new Map<string, Slot>(),
  hits: 0,
  misses: 0,
}));

/**
 * Cap on distinct keys.
 *
 * Higher than sourceCache's 500 because probe keys are per-question rather than
 * per-source, and news rows are small. Map preserves insertion order, so the
 * oldest keys evict first.
 */
export const MAX_PROBE_ENTRIES = 1000;

function evictIfNeeded(): void {
  if (store.slots.size <= MAX_PROBE_ENTRIES) return;
  for (const key of store.slots.keys()) {
    if (store.slots.size <= MAX_PROBE_ENTRIES) break;
    const slot = store.slots.get(key);
    if (slot?.inflight) continue; // never drop a request in progress
    store.slots.delete(key);
  }
}

/**
 * Serve `key` from cache, or fetch it once and store whatever comes back.
 *
 * A fetcher that throws is NOT cached: an upstream 500 is not an answer, and
 * caching it would hide a broken key behind a TTL. The throw propagates so the
 * door can refuse by name.
 */
export function probeCached(
  key: string,
  ttlMs: number,
  fetcher: () => Promise<ProbeItem[]>,
  now: number = Date.now(),
): Promise<ProbeCacheEntry> {
  const slot = store.slots.get(key);

  // Note the absent `items.length > 0`. That absence is this file's reason to
  // exist; see the header before adding it back.
  if (slot?.entry && now < slot.entry.expiresAt) {
    store.hits += 1;
    return Promise.resolve(slot.entry);
  }
  if (slot?.inflight) {
    store.hits += 1;
    return slot.inflight;
  }

  store.misses += 1;
  const inflight = (async () => {
    try {
      const items = await fetcher();
      const entry: ProbeCacheEntry = { items, fetchedAt: now, expiresAt: now + ttlMs };
      store.slots.set(key, { entry, inflight: null });
      return entry;
    } catch (e) {
      // Drop the slot entirely rather than storing a failure. The next ask
      // retries; it does not serve an error for a TTL.
      store.slots.set(key, { entry: slot?.entry ?? null, inflight: null });
      throw e;
    }
  })();

  store.slots.set(key, { entry: slot?.entry ?? null, inflight });
  evictIfNeeded();
  return inflight;
}

/** Read without fetching. Used to answer `fromCache` honestly. */
export function peekProbe(key: string, now: number = Date.now()): ProbeCacheEntry | undefined {
  const slot = store.slots.get(key);
  if (!slot?.entry) return undefined;
  if (now >= slot.entry.expiresAt) return undefined;
  return slot.entry;
}

export function probeCacheStats(): { entries: number; hits: number; misses: number } {
  return { entries: store.slots.size, hits: store.hits, misses: store.misses };
}

/** Test seam. */
export function clearProbeCache(): void {
  store.slots.clear();
  store.hits = 0;
  store.misses = 0;
}

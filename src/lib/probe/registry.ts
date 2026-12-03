/**
 * OSIRIS probe — the provider rows, and the validator that keeps them honest.
 *
 * Shaped after earth/registry.ts, and for the same reason: a registry that
 * accepts a bad row silently is a registry where the failure shows up as a
 * missing layer three weeks later. Every rule below is a sentence a test can
 * print back at whoever broke it.
 *
 * ONE RULE HERE THAT EARTH'S REGISTRY DOES NOT HAVE, and it is the one that
 * matters most: `host` must be unique per provider. These adapters get written
 * by copying the last one, and a copied adapter that keeps the previous
 * vendor's host sends THIS vendor's key to THAT vendor. That is a credential
 * leak wearing a typo's clothes, and nothing else in the file would catch it.
 */

import { osirisLayer, type OsirisRow } from '../layers-catalog';
import type { ProbeProvider } from './provider';
import { gdeltProvider } from './providers/gdelt';
import { worldNewsProvider } from './providers/worldnews';
import { serperProvider } from './providers/serper';
import { acledProvider } from './providers/acled';
import { eventRegistryProvider } from './providers/eventregistry';
import { newsdataProvider } from './providers/newsdata';
import { currentsProvider } from './providers/currents';
import { newscatcherProvider } from './providers/newscatcher';

/**
 * Every on-demand source this server can call.
 *
 * Deliberately short. A provider is added here when its adapter has a fixture
 * test taken from a real response body and a catalogue row carrying the
 * licence — never when its URL is merely known. Writing an adapter against
 * guessed parameter names is how a free tier's daily allowance disappears into
 * discovering that a field was called something else.
 *
 * GDELT is first because it is keyless: it can be proved end to end before
 * anybody has sorted out credentials.
 */
export const PROBE_PROVIDERS: readonly ProbeProvider[] = [
  // Keyless and first, so the spine is provable with no credentials at all.
  gdeltProvider,
  // Area-scoped: take a box, answer about it.
  worldNewsProvider,
  serperProvider,
  acledProvider,
  // Positioned, but narrowed here rather than upstream: the call is global and
  // the rows carry their own coordinates, so runLookup filters after placement.
  eventRegistryProvider,
  // Country-scoped: no box filter exists upstream, so a box-shaped question is
  // refused by name rather than answered with the world.
  newsdataProvider,
  currentsProvider,
  newscatcherProvider,
];

export function providerById(
  id: string,
  table: readonly ProbeProvider[] = PROBE_PROVIDERS,
): ProbeProvider | undefined {
  return table.find(p => p.id === id);
}

/**
 * The catalogue row a provider reads its provenance from.
 *
 * Throws rather than returning null: a provider whose catalogue row is missing
 * cannot state its licence, and an answer without a licence is the one thing
 * this door must never emit. providerRegistryProblems() catches it at test
 * time, so reaching the throw at runtime means the pin was deleted.
 */
export function providerCatalogRow(provider: ProbeProvider): OsirisRow {
  const row = osirisLayer(provider.catalogId);
  if (!row) {
    throw new Error(
      `probe provider ${provider.id} names catalogue row ${provider.catalogId}, which does not exist`,
    );
  }
  return row;
}

/**
 * Problems with the provider table, in words.
 *
 * A validator in the house style, pinned against rows built to break each rule
 * individually. A validator nobody proved rejects anything is a validator that
 * passes everything (Law 31).
 */
export function providerRegistryProblems(
  providers: readonly ProbeProvider[] = PROBE_PROVIDERS,
): string[] {
  const problems: string[] = [];
  const seenIds = new Set<string>();
  const seenHosts = new Set<string>();

  for (const p of providers) {
    if (seenIds.has(p.id)) problems.push(`two providers share the id ${p.id}`);
    seenIds.add(p.id);

    if (seenHosts.has(p.host)) {
      problems.push(
        `two providers share the host ${p.host}; a copied adapter that kept the ` +
          `previous vendor's host would send this vendor's key to that one`,
      );
    }
    seenHosts.add(p.host);

    if (!/^[a-z][a-z0-9_]*$/.test(p.id)) {
      problems.push(`provider id ${JSON.stringify(p.id)} is not snake_case`);
    }

    const row = osirisLayer(p.catalogId);
    if (!row) {
      problems.push(`${p.id} names catalogue row ${p.catalogId}, which does not exist`);
    } else if (row.status !== 'live') {
      problems.push(`${p.id} names catalogue row ${p.catalogId}, whose status is ${row.status}, not live`);
    }

    // null is legitimate and means keyless. Anything else must be a real env
    // var name: an empty string would pass a not-null check while naming
    // nothing, and the door would then look up process.env[''] forever.
    if (p.credentialEnv !== null && !/^[A-Z][A-Z0-9_]*$/.test(p.credentialEnv)) {
      problems.push(`${p.id} credentialEnv ${JSON.stringify(p.credentialEnv)} is not an env var name`);
    }

    // A bare hostname, not a URL: the adapter builds the URL, and a host with a
    // scheme on it would compare unequal to the same host without one, which
    // would defeat the uniqueness rule above.
    if (!/^[a-z0-9.-]+$/.test(p.host)) {
      problems.push(`${p.id} host ${JSON.stringify(p.host)} should be a bare hostname`);
    }

    if (p.timeoutMs >= p.ttlMs) {
      problems.push(
        `${p.id} timeoutMs ${p.timeoutMs} is not less than ttlMs ${p.ttlMs}; ` +
          `a call that outlives its own cache entry can never be served warm`,
      );
    }
    if (p.timeoutMs <= 0) problems.push(`${p.id} timeoutMs must be positive`);

    if (!Number.isInteger(p.quota.perDay) || p.quota.perDay < 1) {
      problems.push(`${p.id} quota.perDay must be a positive whole number`);
    }
    if (p.quota.note.trim() === '') {
      problems.push(`${p.id} quota.note must quote what the vendor states, in words`);
    }

    if (p.capability.needsTopic && !p.capability.query) {
      problems.push(`${p.id} requires a topic but does not declare that it accepts free text`);
    }
    if (!p.capability.maxPerCall || p.capability.maxPerCall < 1) {
      problems.push(`${p.id} capability.maxPerCall must be a positive whole number`);
    }
    if (p.geoTier === 'aspatial') {
      problems.push(`${p.id} is aspatial; a source with no location does not belong on a globe`);
    }
    /* A scoped provider's rows inherit the QUERY's location, so a scoped
       provider that cannot be scoped has no location for them to inherit and
       would anchor every answer nowhere. */
    if (p.geoTier === 'scoped' && !p.capability.bbox && !p.capability.country) {
      problems.push(
        `${p.id} is scoped but accepts neither a bbox nor a country, so its rows ` +
          `would have no query location to be anchored to`,
      );
    }
    if (p.geoTier === 'scoped' && p.precision !== 'scope') {
      problems.push(
        `${p.id} is scoped, so its precision must be 'scope'; it does not know ` +
          `where any individual row is`,
      );
    }
  }

  return problems;
}

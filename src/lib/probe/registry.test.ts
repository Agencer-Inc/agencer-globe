import { describe, it, expect } from 'vitest';
import {
  PROBE_PROVIDERS, providerById, providerCatalogRow, providerRegistryProblems,
} from './registry';
import { probeDoorEnabled, PROBE_DOOR_FLAG } from './settings';
import type { ProbeProvider } from './provider';

const good = (over: Partial<ProbeProvider> = {}): ProbeProvider => ({
  id: 'fake_news',
  // power_plants is the one live generic row in the catalogue, so it is what a
  // fixture can legitimately point at without inventing a row.
  catalogId: 'power_plants',
  credentialEnv: 'FAKE_KEY',
  host: 'fake.example',
  capability: { bbox: true, country: true, query: true, needsTopic: false, since: true, maxPerCall: 100 },
  geoTier: 'native',
  precision: 'point',
  quota: { perDay: 25, note: 'Free tier, as the vendor states it.' },
  timeoutMs: 8_000,
  ttlMs: 600_000,
  request: () => ({ url: 'https://fake.example/', headers: {} }),
  parse: () => [],
  ...over,
});

/** The one problem a fixture built to break exactly one rule should report. */
const only = (over: Partial<ProbeProvider>) => providerRegistryProblems([good(over)]);

describe('the shipping provider table', () => {
  it('has no problems', () => {
    expect(providerRegistryProblems()).toEqual([]);
  });

  /* GDELT is first because it is keyless: it can be proved end to end before
     anybody has sorted out credentials. */
  it('holds the keyless provider, so the spine is provable with no key', () => {
    const keyless = PROBE_PROVIDERS.filter(p => p.credentialEnv === null);
    expect(keyless.map(p => p.id)).toContain('gdelt');
  });

  /* Every shipping provider names a catalogue row, and that row is where its
     licence is read from. A provider without one cannot state its terms. */
  it('gives every shipping provider a live catalogue row', () => {
    for (const p of PROBE_PROVIDERS) {
      expect(providerCatalogRow(p).status, `${p.id}`).toBe('live');
    }
  });

  it('answers nothing for a provider it does not have', () => {
    expect(providerById('not_a_provider')).toBeUndefined();
  });

  /* Every credentialed provider names a DISTINCT env var. Two sharing one is
     how a key for this vendor gets sent to that one — the same failure the
     host rule guards, one layer up. */
  it('gives every credentialed provider its own env var', () => {
    const envs = PROBE_PROVIDERS.map(p => p.credentialEnv).filter((e): e is string => e !== null);
    expect(new Set(envs).size).toBe(envs.length);
  });

  /* Every one that is wired, so a rename or an accidental drop is a named
     failure rather than a layer that quietly stops being offered. */
  it('offers the providers this build ships', () => {
    expect(PROBE_PROVIDERS.map(p => p.id).sort()).toEqual([
      'acled', 'currents', 'eventregistry', 'gdelt', 'newscatcher', 'newsdata',
      'serper_places', 'worldnews',
    ]);
  });

  /* A provider that takes no box and no country cannot be scoped at all, and a
     scoped one would then anchor its answer nowhere. The registry rule covers
     it; this states the split the table actually has, so a capability flipped
     by accident is a named failure. */
  it('splits cleanly into area-scoped and country-scoped', () => {
    const byBox = PROBE_PROVIDERS.filter(p => p.capability.bbox).map(p => p.id).sort();
    const byCountry = PROBE_PROVIDERS.filter(p => !p.capability.bbox).map(p => p.id).sort();

    /* gdelt and eventregistry are in this list for a different reason from the
       rest: neither vendor takes a box. Both answer globally with POSITIONED
       rows, and runLookup narrows them after placement — which only a native
       source may do, since a scoped one would be filtering rows whose positions
       it invented. */
    expect(byBox).toEqual(['acled', 'eventregistry', 'gdelt', 'serper_places', 'worldnews']);
    expect(byCountry).toEqual(['currents', 'newscatcher', 'newsdata']);
    for (const p of PROBE_PROVIDERS.filter(p => !p.capability.bbox)) {
      expect(p.capability.country, p.id).toBe(true);
    }
  });

  it('finds a provider in an injected table', () => {
    expect(providerById('fake_news', [good()])?.id).toBe('fake_news');
  });
});

describe('providerRegistryProblems', () => {
  it('finds nothing wrong with a well-formed provider', () => {
    expect(providerRegistryProblems([good()])).toEqual([]);
  });

  /* PIN PROBE-HOST: the rule with teeth. These adapters get written by copying
     the last one, and a copy that keeps the previous vendor's host sends THIS
     vendor's key to THAT vendor — a credential leak wearing a typo's clothes,
     and nothing else in the file would catch it. */
  it('PIN PROBE-HOST: refuses two providers sharing a host', () => {
    const problems = providerRegistryProblems([
      good({ id: 'a' }),
      good({ id: 'b' }),
    ]);
    expect(problems.join(' ')).toContain('share the host');
    expect(problems.join(' ')).toContain('key to that one');
  });

  it('refuses two providers sharing an id', () => {
    const problems = providerRegistryProblems([
      good({ host: 'a.example' }),
      good({ host: 'b.example' }),
    ]);
    expect(problems.join(' ')).toContain('share the id');
  });

  it('names an id that is not snake_case', () => {
    expect(only({ id: 'FakeNews' }).join(' ')).toContain('snake_case');
  });

  it('names a catalogue row that does not exist', () => {
    expect(only({ catalogId: 'not_a_layer' }).join(' ')).toContain('does not exist');
  });

  /* Licence and source are read from the catalogue row and carried verbatim
     onto every answer. A row that is not live has not been decided about. */
  it('names a catalogue row whose status is not live', () => {
    // `live_news` is a real row whose status is `unsourced` — a layer that
    // ships data hardcoded in this repo with no upstream behind it.
    const problems = only({ catalogId: 'live_news' }).join(' ');
    expect(problems).toContain('not live');
    expect(problems).toContain('unsourced');
  });

  it('names a credentialEnv that is not an env var name', () => {
    expect(only({ credentialEnv: 'fake_key' }).join(' ')).toContain('env var name');
    expect(only({ credentialEnv: '' }).join(' ')).toContain('env var name');
  });

  it('names a host written as a URL rather than a hostname', () => {
    expect(only({ host: 'https://fake.example/' }).join(' ')).toContain('bare hostname');
  });

  /* A call that outlives its own cache entry can never be served warm. */
  it('refuses a timeout that is not shorter than the cache TTL', () => {
    expect(only({ timeoutMs: 600_000, ttlMs: 600_000 }).join(' ')).toContain('not less than ttlMs');
    expect(only({ timeoutMs: 0 }).join(' ')).toContain('positive');
  });

  it('refuses a quota that is not a positive whole number or has no note', () => {
    expect(only({ quota: { perDay: 0, note: 'x' } }).join(' ')).toContain('positive whole number');
    expect(only({ quota: { perDay: 25, note: '  ' } }).join(' ')).toContain('in words');
  });

  it('refuses a provider that requires a topic but does not accept free text', () => {
    const capability = { bbox: true, country: true, query: false, needsTopic: true, since: true, maxPerCall: 10 };
    expect(only({ capability }).join(' ')).toContain('does not declare');
  });

  it('refuses an aspatial provider outright', () => {
    expect(only({ geoTier: 'aspatial' }).join(' ')).toContain('does not belong on a globe');
  });

  /* A scoped provider's rows inherit the QUERY's location. One that cannot be
     scoped has no location for them to inherit. */
  it('refuses a scoped provider that cannot be scoped', () => {
    const capability = { bbox: false, country: false, query: true, needsTopic: false, since: true, maxPerCall: 10 };
    expect(only({ geoTier: 'scoped', precision: 'scope', capability }).join(' '))
      .toContain('no query location');
  });

  it('refuses a scoped provider claiming better than scope precision', () => {
    expect(only({ geoTier: 'scoped', precision: 'point' }).join(' '))
      .toContain("precision must be 'scope'");
  });
});

describe('providerCatalogRow', () => {
  it('reads the row a provider names', () => {
    expect(providerCatalogRow(good()).id).toBe('power_plants');
  });

  /* An answer without a licence is the one thing this door must never emit, so
     a missing row is louder than a null. Reaching this at runtime means the
     registry pin above was deleted. */
  it('throws for a provider whose catalogue row is missing', () => {
    expect(() => providerCatalogRow(good({ catalogId: 'not_a_layer' })))
      .toThrow('does not exist');
  });
});

describe('the probe door flag', () => {
  /* Separate from the earth server's flag: arming a timer over free public
     feeds and arming metered outbound calls are different decisions. */
  /** ProcessEnv requires NODE_ENV, so a fixture env is built rather than a bare object. */
  const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv =>
    ({ NODE_ENV: 'test', ...over }) as NodeJS.ProcessEnv;

  it('is shut unless the flag is exactly "1"', () => {
    expect(probeDoorEnabled(env())).toBe(false);
    expect(probeDoorEnabled(env({ [PROBE_DOOR_FLAG]: '0' }))).toBe(false);
    expect(probeDoorEnabled(env({ [PROBE_DOOR_FLAG]: 'false' }))).toBe(false);
    expect(probeDoorEnabled(env({ [PROBE_DOOR_FLAG]: 'true' }))).toBe(false);
    expect(probeDoorEnabled(env({ [PROBE_DOOR_FLAG]: '1' }))).toBe(true);
  });

  it('is a different flag from the earth server\'s', () => {
    expect(probeDoorEnabled(env({ NEXT_PUBLIC_EARTH_SERVER: '1' }))).toBe(false);
  });
});

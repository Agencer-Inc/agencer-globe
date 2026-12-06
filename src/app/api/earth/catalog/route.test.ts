import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GET } from './route';
import { EARTH_SERVER_FLAG } from '@/lib/earth/settings';
import { EARTH_LAYERS } from '@/lib/earth/registry';
import { LAYER_IDS, OSIRIS_LAYERS, type OsirisRow } from '@/lib/layers-catalog';

interface ServedRow {
  id: string;
  name: string;
  words: string;
  status: string;
  askable: boolean;
  needsKey: boolean;
}

async function served(get: typeof GET = GET): Promise<ServedRow[]> {
  const res = await get();
  expect(res.status).toBe(200);
  return (await res.json()).layers;
}

beforeEach(() => {
  vi.stubEnv(EARTH_SERVER_FLAG, '1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('@/lib/layers-catalog');
  vi.doUnmock('@/lib/earth/registry');
  vi.resetModules();
});

describe('the door is dark until armed', () => {
  it('answers 503, names the switch and serves no rows when the setting is off', async () => {
    vi.stubEnv(EARTH_SERVER_FLAG, '');
    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.refusal).toBe('disabled');
    expect(body.detail).toContain(EARTH_SERVER_FLAG);
    expect(body.layers).toBeUndefined();
  });

  it('reads the switch exactly, so a truthy word that is not 1 stays dark', async () => {
    vi.stubEnv(EARTH_SERVER_FLAG, 'true');
    expect((await GET()).status).toBe(503);
  });
});

describe('GET /api/earth/catalog', () => {
  it('serves one row per catalogue layer, in catalogue order', async () => {
    const rows = await served();
    expect(rows.map(r => r.id)).toEqual(OSIRIS_LAYERS.map(r => r.id));
    expect(new Set(rows.map(r => r.id))).toEqual(new Set(LAYER_IDS));
  });

  it('serves exactly six fields per row and nothing else from the catalogue', async () => {
    const res = await GET();
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['layers', 'ok', 'timestamp']);
    expect(body.ok).toBe(true);
    for (const row of body.layers as ServedRow[]) {
      expect(Object.keys(row).sort(), row.id).toEqual(['askable', 'id', 'name', 'needsKey', 'status', 'words']);
    }
  });

  it('carries name, words and status verbatim from the catalogue row', async () => {
    const byId = new Map(OSIRIS_LAYERS.map(r => [r.id, r]));
    for (const row of await served()) {
      const source = byId.get(row.id as OsirisRow['id'])!;
      expect(row.name, row.id).toBe(source.name);
      expect(row.words, row.id).toBe(source.words);
      expect(row.status, row.id).toBe(source.status);
    }
  });

  it('marks askable exactly the layers the query door registry fetches', async () => {
    const rows = await served();
    const askable = rows.filter(r => r.askable).map(r => r.id).sort();
    expect(askable).toEqual(EARTH_LAYERS.map(l => l.id).sort());
    for (const row of rows) expect(typeof row.askable, row.id).toBe('boolean');
  });

  it('marks needsKey from the catalogue key mark, as a boolean only', async () => {
    const rows = await served();
    const byId = new Map(OSIRIS_LAYERS.map(r => [r.id, r]));
    for (const row of rows) {
      expect(row.needsKey, row.id).toBe(byId.get(row.id as OsirisRow['id'])!.credentialEnv !== null);
    }
    const needs = Object.fromEntries(rows.map(r => [r.id, r.needsKey]));
    expect(needs.cf_outages).toBe(true);
    expect(needs.cf_attacks).toBe(true);
    expect(needs.maritime).toBe(true);
    expect(needs.earthquakes).toBe(false);
    expect(needs.flights).toBe(false);
  });

  it('never serves a key value or the name of a key variable', async () => {
    const sentinels = {
      AIS_API_KEY: 'sentinel-ais-7f3a9c',
      CLOUDFLARE_API_TOKEN: 'sentinel-cloudflare-91c2e4',
      OPENSKY_CLIENT_ID: 'sentinel-opensky-id-5b8d',
      OPENSKY_CLIENT_SECRET: 'sentinel-opensky-secret-2e6f',
    };
    for (const [name, value] of Object.entries(sentinels)) vi.stubEnv(name, value);

    const text = await (await GET()).text();
    for (const value of Object.values(sentinels)) expect(text).not.toContain(value);
    const keyNames = OSIRIS_LAYERS.map(r => r.credentialEnv).filter((n): n is string => n !== null);
    expect(keyNames.length).toBeGreaterThan(0);
    for (const name of keyNames) expect(text).not.toContain(name);
  });

  it('serves a layer added to the catalogue with no change to the route', async () => {
    vi.resetModules();
    vi.doMock('@/lib/layers-catalog', async importOriginal => {
      const real = await importOriginal<typeof import('@/lib/layers-catalog')>();
      const added = {
        ...real.osirisLayer('earthquakes')!,
        id: 'added_layer', doorKey: 'added_layer',
        name: 'Added layer', words: 'A layer that exists only in this test.',
        credentialEnv: 'ADDED_LAYER_KEY',
      } as unknown as OsirisRow;
      return { ...real, OSIRIS_LAYERS: [...real.OSIRIS_LAYERS, added] };
    });
    const { GET: fresh } = await import('./route');

    const rows = await served(fresh);
    expect(rows.at(-1)).toEqual({
      id: 'added_layer', name: 'Added layer', words: 'A layer that exists only in this test.',
      status: 'live', askable: false, needsKey: true,
    });
    expect(rows).toHaveLength(OSIRIS_LAYERS.length + 1);
  });

  it('reads askable from the registry, not from a list of its own', async () => {
    vi.resetModules();
    vi.doMock('@/lib/earth/registry', async importOriginal => {
      const real = await importOriginal<typeof import('@/lib/earth/registry')>();
      return { ...real, earthLayer: (id: string) => (id === 'maritime' ? real.EARTH_LAYERS[0] : undefined) };
    });
    const { GET: fresh } = await import('./route');

    const rows = await served(fresh);
    expect(rows.filter(r => r.askable).map(r => r.id)).toEqual(['maritime']);
  });

  it('is never stored and says it is UTF-8', async () => {
    const res = await GET();
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.get('content-type')).toMatch(/charset=utf-8/i);
  });

  it('says UTF-8 on the refusal too', async () => {
    vi.stubEnv(EARTH_SERVER_FLAG, '');
    expect((await GET()).headers.get('content-type')).toMatch(/charset=utf-8/i);
  });
});

import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * The pane's door, and the reason an operator typing real place names was told
 * they do not exist.
 *
 * planLookup resolves a place against lib/earth/places.ts — FIVE hand-typed
 * boxes. That is right for a synchronous planner that must never be fuzzy, and
 * wrong for a text box labelled "ask about a place". From one session's log:
 *
 *   ?provider=worldnews&place=Poland  400
 *   ?provider=newsdata&place=warsaw   400
 *   ?provider=gdelt&place=JP          400
 *   ?provider=currents&place=japan    200   (one of the five)
 */

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

process.env.NEXT_PUBLIC_EARTH_SERVER = '1';
process.env.NEXT_PUBLIC_PROBE_DOOR = '1';

const { GET } = await import('./route');

const call = async (qs: string) => {
  const { NextRequest } = await import('next/server');
  const res = await GET(new NextRequest(`http://127.0.0.1:3000/api/probe/layer?${qs}`));
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

/** geosearch answers first; whatever the provider is asked for comes after. */
const geocoderReturns = (results: unknown) =>
  fetchMock.mockImplementation(async (url: string) => {
    if (String(url).includes('/api/geosearch')) {
      return { ok: true, status: 200, json: async () => ({ results }) } as Response;
    }
    // The upstream itself — enough shape that placement has something to read.
    return { ok: true, status: 200, json: async () => ({ events: [], articles: [] }) } as Response;
  });

beforeEach(() => { fetchMock.mockReset(); });

describe('a place the five-row table does not hold', () => {
  it('geocodes it instead of refusing, and sends the publisher’s box', async () => {
    geocoderReturns([{ name: 'Poland', bbox: [14.12, 49.0, 24.14, 54.83], lat: 52.2, lng: 19.1 }]);

    const { status } = await call('provider=gdelt&place=Poland');

    expect(status, 'Poland was refused as an unknown place').not.toBe(400);
    const asked = fetchMock.mock.calls.map(c => String(c[0]));
    expect(asked.some(u => u.includes('/api/geosearch')), 'the geocoder was never asked').toBe(true);
  });

  /* A place with no published box still resolves: a small square around the
     point, the same fallback the resolve door's candidates carry. */
  it('derives a box when the geocoder published only a point', async () => {
    geocoderReturns([{ name: 'Warsaw', lat: 52.23, lng: 21.01 }]);
    const { status } = await call('provider=gdelt&place=warsaw');
    expect(status).not.toBe(400);
  });

  /* The one case where "no such place" is the truth. */
  it('refuses when the geocoder answered and knew nothing', async () => {
    geocoderReturns([]);

    const { status, body } = await call('provider=gdelt&place=qqzzxx');

    expect(status).toBe(400);
    expect(body.refusal).toBe('place_unknown');
    expect(String(body.detail)).toContain('qqzzxx');
    expect(body.items).toEqual([]);
  });

  /* Could-not-ask is not no-such-place, and reporting it as one is the fault
     /api/geosearch now answers 504 to prevent. */
  it('separates a geocoder that fell over from a place that does not exist', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/geosearch')) {
        return { ok: false, status: 504, json: async () => ({}) } as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    });

    const { status, body } = await call('provider=gdelt&place=Poland');

    expect(status).toBe(504);
    expect(body.refusal).not.toBe('place_unknown');
    expect(String(body.detail)).toContain('504');
  });

  /* The five reviewed rows are still tried first, so a demo place never depends
     on an upstream being reachable. */
  it('does not geocode a place the table already holds', async () => {
    geocoderReturns([{ name: 'should not be asked', lat: 0, lng: 0 }]);

    await call('provider=gdelt&place=tokyo');

    const asked = fetchMock.mock.calls.map(c => String(c[0]));
    expect(asked.some(u => u.includes('/api/geosearch')), 'a hand row was sent to the geocoder').toBe(false);
  });
});

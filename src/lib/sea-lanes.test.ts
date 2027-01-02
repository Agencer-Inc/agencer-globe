// THE GREAT SEA LANES: the file that the globe draws, and the small card of one of them.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { laneCard, laneMiles, lanesHere, type SeaLane } from './sea-lanes';

type Row = { readonly properties: SeaLane; readonly geometry: { readonly type: string; readonly coordinates: readonly (readonly [number, number])[] } };
const LANES = (JSON.parse(readFileSync('public/data/sea-lanes.json', 'utf8')) as { readonly features: readonly Row[] }).features;
const D = Math.PI / 180;
const km = ([a, b]: readonly [number, number], [c, d]: readonly [number, number]): number => 2 * 6371 * Math.asin(Math.sqrt(Math.sin((d - b) * D / 2) ** 2 + Math.cos(b * D) * Math.cos(d * D) * Math.sin((c - a) * D / 2) ** 2));

describe('the file', () => {
  it('names each lane by its two ports, says what goes there, and how thick it is drawn', () => {
    expect(LANES.length).toBeGreaterThan(40);
    for (const { properties: p } of LANES) {
      expect(p.from).not.toBe(p.to);
      expect(['goods', 'oil', 'ore', 'grain']).toContain(p.what);
      expect([1, 2, 3]).toContain(p.thick);
    }
    expect(new Set(LANES.map(({ properties: p }) => `${p.from}|${p.to}|${p.what}`)).size).toBe(LANES.length);
  });

  it('follows the round Earth in short steps, over the date line too, and its length is the one that it says', () => {
    for (const { properties: p, geometry: g } of LANES) {
      const steps = g.coordinates.slice(1).map((at, i) => [Math.abs(at[0] - g.coordinates[i]![0]), km(g.coordinates[i]!, at)] as const);
      expect(Math.max(...steps.map((s) => s[0])), `${p.from} to ${p.to}`).toBeLessThan(8);
      expect(Math.max(...steps.map((s) => s[1])), `${p.from} to ${p.to}`).toBeLessThan(160);
      expect(steps.reduce((sum, s) => sum + s[1], 0) / p.km).toBeGreaterThan(0.97);
      expect(steps.reduce((sum, s) => sum + s[1], 0) / p.km).toBeLessThan(1.03);
    }
  });

  it('takes no liner through the ice of the north, and none into the storms of the far south', () => {
    for (const { properties: p, geometry: g } of LANES) {
      const at = g.coordinates.map((c) => c[1]);
      expect(Math.min(...at), `${p.from} to ${p.to}`).toBeGreaterThan(-50);
      expect(Math.max(...at), `${p.from} to ${p.to}`).toBeLessThan(62);
    }
  });

  it('shows no lane that an embargo has ended: no ship brings Russian crude into the European Union since December 2022', () => {
    expect(LANES.filter(({ properties: p }) => ['Primorsk', 'Murmansk', 'Ust-Luga'].includes(p.from)).map(({ properties: p }) => `${p.from} to ${p.to}`)).toEqual([]);
  });
});

describe('the card of one', () => {
  const lane: SeaLane = { from: 'Shanghai', to: 'Rotterdam', what: 'goods', thick: 3, km: 19280 };
  it('says from where to where, what goes there, and about how far it is in miles', () => {
    const card = laneCard([lane], 'padding:1px;');
    for (const words of ['Shanghai to Rotterdam', 'Mostly goods in containers', '12,000 miles']) expect(card).toContain(words);
    expect(laneMiles(800)).toBe('500');
    expect(card).not.toContain('this water');
  });
  it('where several share one water it names the thickest, and says how many more there are, each of them once', () => {
    const oil: SeaLane = { from: 'Ras Tanura', to: 'Mumbai', what: 'oil', thick: 2, km: 2480 }, thin: SeaLane = { ...oil, to: 'Colombo', thick: 1 };
    expect(lanesHere([thin, oil, lane, lane, thin]).map((l) => l.to)).toEqual(['Rotterdam', 'Mumbai', 'Colombo']);
    expect(laneCard(lanesHere([thin, oil, lane, lane]), '')).toContain('2 more lanes take this water');
    expect(laneCard(lanesHere([oil, lane]), '')).toContain('One more lane takes this water');
    expect(laneCard([], '')).toBe('');
  });
  it('lets no name write into the page', () => {
    expect(laneCard([{ ...lane, from: '<img src=x onerror=1>' }], '')).not.toContain('<img');
  });
});

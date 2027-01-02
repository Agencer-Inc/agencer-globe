/**
 * The great sea lanes of the world (public/data/sea-lanes.json): which port to which, what goes there most, and the way round the land.
 *
 * Each way is worked out, not tracked: the shortest one over open water from port to port, through straits and canals, round the Cape and not through the ice. Which pairs there are and how thick a line is drawn is general
 * knowledge of the sea trade in three steps. So a card says from where to where, what, and how far, and no number of ships.
 */
export interface SeaLane {
  readonly from: string;
  readonly to: string;
  readonly what: 'goods' | 'oil' | 'ore' | 'grain';
  /** 1, 2 or 3: how much goes there, seen among the others. */
  readonly thick: number;
  readonly km: number;
}

const WHAT: Readonly<Record<SeaLane['what'], string>> = { goods: 'Mostly goods in containers', oil: 'Mostly oil', ore: 'Mostly ore and coal', grain: 'Mostly grain' };
const INK: Readonly<Record<SeaLane['what'], string>> = { goods: '#00BCD4', oil: '#FF9500', ore: '#B0BEC5', grain: '#F9A825' };

/** Miles by sea, as everywhere in the app he reads miles (1 mile = 1.609 km), rounded as such a length is known. */
export const laneMiles = (km: number): string => (Math.round(km / 1.609344 / 50) * 50).toLocaleString('en-US');

const text = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The lanes under a finger, each of them once, the thickest first: many share one water, as in the Strait of Malacca. */
export function lanesHere(found: readonly SeaLane[]): readonly SeaLane[] {
  const once = new Map(found.map(lane => [`${lane.from}|${lane.to}|${lane.what}`, lane] as const));
  return [...once.values()].sort((a, b) => Number(b.thick) - Number(a.thick));
}

/** The card of a lane, and how many more go the same way there. */
export function laneCard(lanes: readonly SeaLane[], glass: string): string {
  const [lane, ...more] = lanes;
  if (lane === undefined) return '';
  const ink = INK[lane.what] ?? INK.goods;
  return `<div style="${glass}border:1px solid ${ink}40;">
        <div style="color:${ink};font-weight:bold;font-size:11px;margin-bottom:4px;">${text(lane.from)} to ${text(lane.to)}</div>
        <div style="font-size:9px;color:#aaa;">${WHAT[lane.what] ?? WHAT.goods}</div>
        <div style="font-size:9px;color:#aaa;">About <span style="color:#fff;">${laneMiles(Number(lane.km))} miles</span> by sea</div>${more.length === 0 ? '' : `
        <div style="font-size:9px;color:#aaa;margin-top:4px;">${more.length === 1 ? 'One more lane takes' : `${more.length} more lanes take`} this water</div>`}
      </div>`;
}

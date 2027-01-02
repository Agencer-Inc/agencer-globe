import type { DroppedPin } from './control-door';

/** Two points so near to each other, in degrees, are the same place. */
const SAME = 0.01;

/**
 * A LINE BETWEEN TWO NAMED PLACES NEEDS NO NAME OF ITS OWN. "San Francisco to
 * Warsaw" stood small in the sea under the middle of the line, while a pin at each
 * of its ends said the same words where they belong (seen on Jan 1 2027). The line
 * keeps its name in what the page tells of itself; it is only not written twice.
 */
export function isNamedAtItsEnds(line: readonly (readonly number[])[], pins: Iterable<Pick<DroppedPin, 'lng' | 'lat' | 'label'>>): boolean {
  const named = [...pins].filter(({ label }) => label !== null && label !== '');
  const turn = (a: number, b: number): number => Math.abs(((((a - b) % 360) + 540) % 360) - 180); // the same place over the date line too
  return line.length > 1 && [line[0]!, line.at(-1)!].every(([lng, lat]) => named.some((pin) => turn(pin.lng, lng!) < SAME && Math.abs(pin.lat - lat!) < SAME));
}

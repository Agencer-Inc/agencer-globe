/**
 * THE WHOLE SPHERE, IN A SMALL PICTURE TOO.
 *
 * The camera may go back as far as zoom 1.5, and there the sphere is some 390
 * points wide. In a picture that is narrower (the canvas beside the chat is 320
 * wide in a small window) it was cut on both sides, and a way from San Francisco
 * to Warsaw began outside of it: no fit could go any farther back.
 */
export const LEAST_ZOOM = 1.5;
/** So wide a picture shows the whole sphere at LEAST_ZOOM, with a little air. */
const ITS_WIDTH = 410;
/** A narrower picture than this shows no globe that one could read. */
const NO_PICTURE = 120;

/** How far back the camera may go in a picture of this size. Nobody knows the size of a picture that is not laid out yet. */
export function leastZoom(wide: number, high: number): number {
  if (!(wide > 0 && high > 0)) return LEAST_ZOOM;
  return Math.min(LEAST_ZOOM, LEAST_ZOOM + Math.log2(Math.max(NO_PICTURE, Math.min(wide, high)) / ITS_WIDTH));
}

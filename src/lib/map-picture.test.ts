import { afterEach, describe, expect, it, vi } from 'vitest';
import { pictureOf } from './map-picture';

/** A map that draws when it is told to, and fires `render` behind its drawing. */
function mapThat(draws: () => void) {
  const heard: Array<() => void> = [], canvas = { shows: 'nothing' };
  return {
    canvas,
    map: {
      once: (_name: string, then: () => void) => void heard.push(then),
      triggerRepaint: vi.fn(),
      getCanvas: () => canvas,
    } as unknown as Parameters<typeof pictureOf>[0],
    draw() {
      draws();
      for (const then of heard.splice(0)) then();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('one picture of the map as it stands', () => {
  it('asks the map to draw once more, and takes the canvas behind that drawing and not before it', async () => {
    const taken: string[] = [];
    vi.stubGlobal('createImageBitmap', async (canvas: { shows: string }) => (taken.push(canvas.shows), { of: canvas.shows }));
    const page = mapThat(() => void (page.canvas.shows = 'the globe')), picture = pictureOf(page.map);
    expect(page.map.triggerRepaint).toHaveBeenCalledOnce();
    expect(taken).toEqual([]);
    page.draw();
    expect(await picture).toEqual({ of: 'the globe' });
  });

  it('a browser that cannot take it says so, and nothing is thrown into the map\'s own drawing', async () => {
    vi.stubGlobal('createImageBitmap', () => { throw new Error('no such thing here'); });
    const page = mapThat(() => undefined), picture = pictureOf(page.map);
    expect(() => page.draw()).not.toThrow();
    await expect(picture).rejects.toThrow('no such thing here');
  });
});

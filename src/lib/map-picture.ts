import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * ONE PICTURE OF THE MAP AS IT STANDS NOW, for the app that holds this page in
 * a frame: its whole window breaks into dust and comes back in another look, and
 * no page can read another one's picture for itself (fg, Dec 30 2026).
 *
 * A WebGL canvas holds its picture only until the browser has shown it, so it is
 * taken in the map's own `render`, which fires at the end of the drawing, before
 * anything else runs (maplibre-gl-dev.mjs, Map._render). The map is asked to draw
 * once more for it: nothing moves, nothing loads. The place round the globe is
 * clear in it, as on the page (lib/globe-edge.ts).
 */
export function pictureOf(map: Pick<MapLibreMap, 'once' | 'triggerRepaint' | 'getCanvas'>): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    map.once('render', () => {
      try {
        createImageBitmap(map.getCanvas()).then(resolve, reject);
      } catch (e) {
        reject(e);
      }
    });
    map.triggerRepaint();
  });
}

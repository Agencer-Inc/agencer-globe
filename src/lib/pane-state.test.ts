import { describe, it, expect } from 'vitest';
import { buildPaneReport, type PaneSnapshot } from './pane-state';

const snapshot: PaneSnapshot = {
  activeLayers: { day_night: true, news_probe: true, flights: false },
  counts: { news_probe: 3 },
  layerParams: { news_probe: { provider: 'gdelt', place: 'Tokyo', bbox: null, country: null, topic: null, since: null } },
  probeSources: { news_probe: ['gdelt', 'eventregistry'] },
  probeStatus: { news_probe: { gdelt: { state: 'ok', rows: 3 }, eventregistry: { state: 'error', detail: 'no key' } } },
  camera: { lat: 35.6, lng: 139.7, zoom: 8, bounds: { west: 139.5, south: 35.5, east: 140.0, north: 35.8 } },
  chrome: {
    chromeVisible: false, showMarkets: false, showAlerts: false, showSpaceCam: false,
    showScmPanel: true, showIntel: false, showDrawing: false, showDesktopSearch: false,
    showDirections: false, showRemote: false, showArcGIS: false,
    mobilePanel: null, isFullscreen: false,
  },
  view: { projection: 'globe', basemap: 'dark', theme: 'core', terrainFocus: 0, terrainStatus: 'idle', look: { name: 'white', colour: '#ff7f50' }, inView: { lat: 48.86, lng: 2.35, zoom: 10, rows: { earthquakes: 0 }, coming: [] } },
  shapes: { drawn: [{ id: 's1', name: 'test box', kind: 'rectangle' }], selected: 's1', drawMode: null },
  selectedFeature: null,
  activeCamera: null,
};

describe('buildPaneReport', () => {
  it('carries the layers, counts and questions', () => {
    const r = buildPaneReport(snapshot);
    expect(r.layers.news_probe).toBe(true);
    expect(r.counts.news_probe).toBe(3);
    expect(r.asked.news_probe).toEqual({
      provider: 'gdelt', place: 'Tokyo', sources: ['gdelt', 'eventregistry'],
    });
  });

  it('reports per-source probe status so empty and failed are different facts', () => {
    const r = buildPaneReport(snapshot);
    expect(r.layerStatus.news_probe).toEqual({
      gdelt: { state: 'ok', rows: 3 },
      eventregistry: { state: 'error', detail: 'no key' },
    });
  });

  it('carries the camera bounds, not only the centre', () => {
    const r = buildPaneReport(snapshot);
    expect(r.camera).toEqual({
      lat: 35.6, lng: 139.7, zoom: 8,
      bounds: { west: 139.5, south: 35.5, east: 140.0, north: 35.8 },
    });
  });

  it('reports the interface: panels, projection, basemap', () => {
    const r = buildPaneReport(snapshot);
    expect(r.chrome.showScmPanel).toBe(true);
    expect(r.chrome.chromeVisible).toBe(false);
    expect(r.view).toEqual({
      projection: 'globe', basemap: 'dark', theme: 'core', terrainFocus: 0, terrainStatus: 'idle', look: { name: 'white', colour: '#ff7f50' },
      inView: { lat: 48.86, lng: 2.35, zoom: 10, rows: { earthquakes: 0 }, coming: [] },
    });
  });

  it('reports drawn shapes and the selection', () => {
    const r = buildPaneReport(snapshot);
    expect(r.shapes.drawn).toEqual([{ id: 's1', name: 'test box', kind: 'rectangle' }]);
    expect(r.shapes.selected).toBe('s1');
  });

  it('reports no open pin as null rather than omitting it', () => {
    const r = buildPaneReport(snapshot);
    expect(r.selectedFeature).toBeNull();
  });

  it('omits a question for a layer that was never asked one', () => {
    const r = buildPaneReport({ ...snapshot, layerParams: {}, probeSources: {} });
    expect(r.asked).toEqual({});
  });

  it('reports a null camera before the map has settled', () => {
    const r = buildPaneReport({ ...snapshot, camera: null });
    expect(r.camera).toBeNull();
  });
});

// @vitest-environment happy-dom
//
// THE PAGE WITHOUT MENUS (`?menus=none`): the whole page, with every panel it
// mounts by itself, and no network. The parts it loads on demand are stood in
// for: the map by a plain mark, every other one by a button, so a panel that
// slips past the gate is counted like any other.

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/dynamic', () => ({
  default: (load: () => unknown) => {
    const isMap = String(load).includes('OsirisMap');
    return function OnDemand({ activeLayers }: { activeLayers?: Record<string, boolean> }) {
      return createElement(isMap ? 'i' : 'button', isMap ? { id: 'map', 'data-on': Object.keys(activeLayers!).filter((id) => activeLayers![id]).join() } : {});
    };
  },
}));

// happy-dom rejects an animation of its own when it is cancelled at unmount: without it framer-motion runs in plain steps.
Reflect.deleteProperty(Element.prototype, 'animate');

const { default: Page } = await import('./page');

const APP = 'https://app.test';
let root: Root | null = null;

async function open(search: string) {
  window.history.replaceState(null, '', `/${search}`);
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(Page)); });
}
const main = () => document.querySelector('main')!;
const buttons = () => document.querySelectorAll('button').length;
/** One order through the page's own door, and what it answers. */
async function order(verb: Record<string, unknown>) {
  const source = { postMessage: vi.fn() };
  const event = new MessageEvent('message', { data: { v: 1, id: 'o1', ...verb }, origin: APP });
  Object.defineProperty(event, 'source', { value: source });
  await act(async () => { window.dispatchEvent(event); await vi.advanceTimersByTimeAsync(500); });
  return source.postMessage.mock.calls.map(([ack]) => ack);
}
const press = (key: string, over: KeyboardEventInit = {}) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, ...over })); });

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.stubEnv('NEXT_PUBLIC_CONTROL_ORIGINS', APP);
  vi.stubGlobal('fetch', async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => '' }));
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('the page without menus', () => {
  it('holds the map and nothing else', async () => {
    await open('?control=1&look=white&menus=none');
    expect(buttons()).toBe(0);
    expect([...main().children].map((e) => e.id)).toEqual(['map']);
  });

  it('no key and no address word brings them back', async () => {
    await open('?control=1&menus=none&chrome=1');
    for (const key of ['l', 'm', 'c', 'i', 's', '?']) await press(key);
    await press('f', { ctrlKey: true });
    expect(main().dataset.chrome).toBe('hidden');
    expect(buttons()).toBe(0);
    expect(main().children).toHaveLength(1);
  });

  it('has no layer on until one is asked for, the night\'s shade neither', async () => {
    const on = () => document.getElementById('map')!.dataset.on;
    await open('?control=1&menus=none');
    expect(on()).toBe('');
    expect(await order({ verb: 'set_layers', on: ['day_night'] })).toEqual([expect.objectContaining({ ok: true })]);
    expect(on()).toBe('day_night');
    await act(async () => { root!.unmount(); });
    await open('?menus=none&layers=day_night,flights');
    expect(on()).toBe('flights,day_night');
    await act(async () => { root!.unmount(); });
    await open('?control=1');
    expect(on()).toBe('day_night');
  });

  it('set_chrome is told by name that there is nothing to show', async () => {
    await open('?control=1&menus=none');
    expect(await order({ verb: 'set_chrome', visible: true })).toEqual([expect.objectContaining({ ok: false, refused: 'menus_off' })]);
    expect(main().dataset.chrome).toBe('hidden');
  });

  it('with its menus is the page as it was', async () => {
    await open('?control=1');
    expect(main().children.length).toBeGreaterThan(10);
    expect(main().firstElementChild?.getAttribute('aria-label')).toBe('Show the panels');
    expect(await order({ verb: 'set_chrome', visible: true })).toEqual([expect.objectContaining({ ok: true })]);
    expect(main().dataset.chrome).toBe('shown');
    await press('l');
    expect(main().dataset.chrome).toBe('hidden');
    await press('l');
    expect(main().dataset.chrome).toBe('shown');
    expect(buttons()).toBeGreaterThan(10);
  });
});

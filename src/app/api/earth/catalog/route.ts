import { jsonUtf8 } from '@/lib/json-utf8';
import { earthLayer } from '@/lib/earth/registry';
import { earthServerEnabled, EARTH_SERVER_FLAG } from '@/lib/earth/settings';
import { OSIRIS_LAYERS } from '@/lib/layers-catalog';

/**
 * OSIRIS earth server: the list of layers. One row per catalogue layer, read from
 * layers-catalog.ts and the query door's registry at request time, never copied here.
 */

/**
 * Answers any caller. Row text already ships with the page; askable comes from the server's
 * registry but is safe to serve: one boolean per layer with no key, value or row data, and a
 * caller header is self-declared, so it would guard nothing. Dark behind the earth switch.
 */
export async function GET() {
  if (!earthServerEnabled()) {
    return jsonUtf8(
      {
        ok: false,
        refusal: 'disabled',
        detail: `Earth server is off. Set ${EARTH_SERVER_FLAG}=1 to arm it.`,
        timestamp: new Date().toISOString(),
      },
      { status: 503 },
    );
  }

  return jsonUtf8(
    {
      ok: true,
      // Field by field, never a spread: a row also carries source prose and its key's
      // variable name, and this door serves neither. askable: the query door has rows.
      layers: OSIRIS_LAYERS.map(row => ({
        id: row.id,
        name: row.name,
        words: row.words,
        status: row.status,
        askable: earthLayer(row.id) !== undefined,
        needsKey: row.credentialEnv !== null,
      })),
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

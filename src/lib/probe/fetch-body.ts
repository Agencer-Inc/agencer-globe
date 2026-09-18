/**
 * OSIRIS probe — the one place this directory reaches the network.
 *
 * Adapters build a URL and read a body and never call anything themselves,
 * which is what lets an adapter be proved from a checked-in fixture without a
 * key and without spending a call to discover that a parameter was misnamed.
 *
 * WHY THIS IS ITS OWN FILE. Both doors — the brain's POST /api/earth/lookup and
 * the pane's GET /api/probe/layer — need it, and two copies of a fetch is two
 * places for a timeout rule to drift. It lived in both routes first and they
 * had already started to differ.
 */

import type { ProbeRequest } from './provider';

/**
 * How much of a failing upstream's body to carry into the error.
 *
 * Enough for a sentence of explanation, short enough that an HTML error page
 * does not end up in a model's context or a log line.
 */
export const MAX_ERROR_BODY = 300;

/**
 * Pull the human-readable reason out of a failed response body.
 *
 * Our own routes answer `{ ok: false, refusal, detail }` and vendors answer
 * all sorts of shapes, so this looks for the fields that usually carry prose
 * and falls back to the raw text. Never throws: a body we cannot read is
 * simply no extra detail, not a second failure on top of the first.
 */
export function explain(body: string): string {
  const text = body.trim();
  if (text === '') return '';

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    for (const key of ['detail', 'error', 'message', 'msg', 'reason']) {
      const value = parsed[key];
      if (typeof value === 'string' && value.trim() !== '') return value.slice(0, MAX_ERROR_BODY);
    }
  } catch {
    // Not JSON. The raw text is still better than nothing.
  }
  return text.slice(0, MAX_ERROR_BODY);
}

/**
 * One request, decoded but not interpreted.
 *
 * A NON-2xx CARRIES THE UPSTREAM'S OWN WORDS. This threw `HTTP 502` and
 * discarded the body, which is how a GDELT timeout reached a model as "gdelt
 * failed: HTTP 502" — a status code where the route had written an actual
 * sentence saying what went wrong. Every refusal in this codebase is by name
 * and in words; silently dropping the one explanation the upstream bothered to
 * send is the opposite of that.
 */
export async function fetchProbeBody(
  request: ProbeRequest,
  timeoutMs: number,
): Promise<unknown> {
  // Global fetch rather than lib/httpJson, which is https-only: an adapter is
  // allowed to read this app's own http route, which is how the keyless GDELT
  // provider reuses the ZIP/TSV parser that already exists.
  const method = request.method ?? 'GET';

  /* ONE CONTENT-TYPE, NOT TWO SPELLINGS OF IT.
     This read `{ ...request.headers, 'Content-Type': 'application/json' }`, and
     an adapter that had already set `content-type` in lower case kept BOTH:
     object keys are case-sensitive, so the spread does not overwrite. Headers
     are case-INsensitive, so undici then joined them and sent

       content-type: application/json, application/json

     which is not a media type any parser accepts. Event Registry read the body
     as empty, found no apiKey in it, and answered 401 "User is not logged in" —
     an authentication error for a request whose key was perfectly good and
     present. Byte-identical bodies sent with a single header returned 200.

     So the default is only applied when the adapter did not state one, compared
     the way HTTP compares header names. */
  const headers: Record<string, string> = { ...request.headers };
  if (method === 'POST' && !Object.keys(headers).some(h => h.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(request.url, {
    method,
    headers,
    ...(method === 'POST' ? { body: JSON.stringify(request.body ?? {}) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
    cache: 'no-store',
  });

  if (!res.ok) {
    const detail = explain(await res.text().catch(() => ''));
    throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
  }

  return res.json();
}

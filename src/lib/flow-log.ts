/**
 * FLOW-LOG (Dec 3 ride, temporary diagnostics; remove after the G1 fix).
 *
 * Every step of "brain asks the globe to frame a place" on one timeline: the
 * door, the map's loading and settling, every camera move. Each event goes to
 * the browser console and, in development only, to this server's
 * /api/flow-log, which prints it to the dev server's stdout so the whole flow
 * can be read in one file. Fire-and-forget: a lost line never breaks the page.
 */
export function flowLog(event: string, data?: Record<string, unknown>): void {
  if (process.env.NODE_ENV !== 'development') return;
  const line = { src: 'globe', t: new Date().toISOString(), event, ...(data ? { data } : {}) };
  try { console.info('[globe-flow]', event, data ?? ''); } catch { /* no console */ }
  try {
    void fetch('/api/flow-log', {
      method: 'POST',
      body: JSON.stringify(line),
      keepalive: true,
    }).catch(() => { /* the log is best-effort */ });
  } catch { /* no fetch */ }
}

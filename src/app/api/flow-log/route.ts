/**
 * FLOW-LOG (Dec 3 ride, temporary diagnostics; remove after the G1 fix).
 *
 * A sink for lib/flow-log.ts (the globe frame) and the parent web app's
 * globe-flow-log.ts: each POSTed line is printed to this dev server's stdout,
 * so the globe frame and its parent land on ONE timeline in one file. The
 * parent posts cross-origin as a simple no-cors request, so no CORS answer is
 * needed. Development only: in any other build this door does not exist.
 */
export async function POST(request: Request): Promise<Response> {
  if (process.env.NODE_ENV !== 'development') return new Response(null, { status: 404 });
  const text = (await request.text()).slice(0, 2000);
  console.log(`[flow] ${text}`);
  return new Response(null, { status: 204 });
}

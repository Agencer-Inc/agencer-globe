/**
 * OSIRIS probe — the ACLED access token.
 *
 * ACLED IS THE ONE VENDOR HERE THAT ISSUES NO API KEY. The old `key=` + `email=`
 * query pair is retired; it is OAuth now, and the only thing an operator can put
 * in a .env file is their myACLED email and password. Those are exchanged for an
 * access token good for 24 hours and a refresh token good for 14 days.
 *
 * WHY THIS IS NOT IN THE ADAPTER. `requestAcled(plan, credential)` is a pure
 * builder and the fixture tests depend on it staying one: a token refresh inside
 * it would put a network call in the function they call to assert a URL. The
 * adapter's own header said as much and then had nowhere to put the exchange,
 * so `ACLED_ACCESS_TOKEN` asked the operator to be the refresh loop — a variable
 * that had to be re-pasted every morning or the layer went quiet.
 *
 * WHAT IT COSTS. The exchange is a second network call, but only on the first
 * lookup of the day: the token is held in the process singleton and reused until
 * it is nearly expired. It is never written back into process.env, because that
 * would leak it into every child process and every serialised environment dump.
 *
 * Docs: https://acleddata.com/api-documentation/getting-started
 */

import { processSingleton } from '../process-singleton';

const TOKEN_URL = 'https://acleddata.com/oauth/token';

/**
 * Renew a little early. A token that expires between the check and the vendor
 * reading it is indistinguishable from a wrong one, and the answer to that
 * 401 is not obvious to whoever sees it.
 */
const RENEW_MARGIN_MS = 5 * 60_000;

/** The exchange is not the thing being measured; it is the thing in the way. */
const EXCHANGE_TIMEOUT_MS = 15_000;

interface TokenState {
  accessToken: string | null;
  refreshToken: string | null;
  /** Epoch ms after which the access token must not be used. */
  expiresAt: number;
  /** Shared by concurrent lookups so a cold start makes ONE exchange. */
  inflight: Promise<string> | null;
}

const state = processSingleton<TokenState>('probe.acled.token', () => ({
  accessToken: null,
  refreshToken: null,
  expiresAt: 0,
  inflight: null,
}));

interface TokenResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/**
 * One POST to the token endpoint, form-encoded as the vendor documents.
 *
 * `client_id` and `scope` are hard-coded strings in ACLED's own documentation,
 * not settings — they are the same for every account, and making them
 * configurable would invite somebody to change them to something that fails
 * with a message about credentials.
 */
async function exchange(form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    /* The body carries the reason — invalid_grant for a wrong password,
       invalid_client for a mangled client_id — and it is far more useful than
       the status. Truncated because it is third-party text on an error path. */
    throw new Error(`ACLED token endpoint answered ${res.status}: ${text.slice(0, 200)}`);
  }

  try {
    return JSON.parse(text) as TokenResponse;
  } catch {
    throw new Error(`ACLED token endpoint answered ${res.status} with something that is not JSON`);
  }
}

/** Store what came back, or say which field was missing. */
function adopt(body: TokenResponse): string {
  const access = str(body.access_token);
  if (access === null) throw new Error('ACLED token response carried no access_token');

  const lifetimeSec = typeof body.expires_in === 'number' && Number.isFinite(body.expires_in)
    ? body.expires_in
    : 86_400; // the documented 24h, when the vendor omits it

  state.accessToken = access;
  state.refreshToken = str(body.refresh_token) ?? state.refreshToken;
  state.expiresAt = Date.now() + Math.max(0, lifetimeSec * 1000 - RENEW_MARGIN_MS);
  return access;
}

/** Test seam, and the way a 401 asks for a fresh grant. */
export function clearAcledToken(): void {
  state.accessToken = null;
  state.refreshToken = null;
  state.expiresAt = 0;
  state.inflight = null;
}

/**
 * The token to put in the Authorization header.
 *
 * Order: a hand-pinned token wins outright (the debugging escape hatch), then a
 * cached one that is still good, then a refresh, then a full password grant.
 * The refresh is tried before the password because it is what the vendor asks
 * for and it keeps the password out of the wire once a day.
 */
export async function acledAccessToken(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const pinned = env.ACLED_ACCESS_TOKEN?.trim();
  if (pinned) return pinned;

  if (state.accessToken && Date.now() < state.expiresAt) return state.accessToken;
  if (state.inflight) return state.inflight;

  const username = env.ACLED_USERNAME?.trim() ?? '';
  const password = env.ACLED_PASSWORD?.trim() ?? '';
  if (!username || !password) {
    throw new Error(
      'ACLED_USERNAME and ACLED_PASSWORD must both be set: ACLED issues no API key, ' +
      'only an OAuth token in exchange for myACLED credentials.',
    );
  }

  const inflight = (async () => {
    // A refresh token outlives the access token by thirteen days, so most
    // mornings this is the whole story.
    if (state.refreshToken) {
      try {
        return adopt(await exchange({
          refresh_token: state.refreshToken,
          grant_type: 'refresh_token',
          client_id: 'acled',
        }));
      } catch {
        // Expired, revoked, or the account's password changed. Fall through and
        // pay for a full grant rather than reporting a refresh failure as an
        // authentication failure.
        state.refreshToken = null;
      }
    }

    return adopt(await exchange({
      username,
      password,
      grant_type: 'password',
      client_id: 'acled',
      scope: 'authenticated',
    }));
  })();

  state.inflight = inflight;
  try {
    return await inflight;
  } finally {
    // Never leave a settled promise parked where the next caller would await it.
    if (state.inflight === inflight) state.inflight = null;
  }
}

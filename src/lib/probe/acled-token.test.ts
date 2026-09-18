import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { acledAccessToken, clearAcledToken } from './acled-token';

/**
 * ACLED is the one vendor on this list that issues no API key.
 *
 * `ACLED_ACCESS_TOKEN` asked the operator to be the refresh loop: the token it
 * wanted lasts 24 hours, so the variable had to be re-pasted every morning or
 * the layer went quiet with an authentication error. What an operator can
 * actually keep in a .env file is their myACLED email and password, and the
 * vendor will exchange those for a token.
 */

const fetchMock = vi.fn();

const ok = (body: unknown) =>
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify(body) });

const fail = (status: number, body: string) =>
  fetchMock.mockResolvedValueOnce({ ok: false, status, text: async () => body });

/** Cast because ProcessEnv insists on NODE_ENV; the function reads three keys. */
const env = (o: Record<string, string>) => o as NodeJS.ProcessEnv;
const CREDS = env({ ACLED_USERNAME: 'someone@example.com', ACLED_PASSWORD: 'hunter2' });

/** The form ACLED documents, read back off the call under test. */
const formOf = (call: number) =>
  new URLSearchParams((fetchMock.mock.calls[call]![1] as RequestInit).body as string);

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  clearAcledToken();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearAcledToken();
});

describe('the password grant', () => {
  it('sends exactly the five fields the vendor documents', async () => {
    ok({ access_token: 'T1', refresh_token: 'R1', expires_in: 86400 });

    expect(await acledAccessToken(CREDS)).toBe('T1');

    expect(fetchMock.mock.calls[0]![0]).toBe('https://acleddata.com/oauth/token');
    const form = formOf(0);
    expect(form.get('username')).toBe('someone@example.com');
    expect(form.get('password')).toBe('hunter2');
    expect(form.get('grant_type')).toBe('password');
    // Hard-coded strings in ACLED's own docs, identical for every account.
    expect(form.get('client_id')).toBe('acled');
    expect(form.get('scope')).toBe('authenticated');
  });

  it('posts form-encoded, which is what the endpoint accepts', async () => {
    ok({ access_token: 'T1', expires_in: 86400 });
    await acledAccessToken(CREDS);

    const init = fetchMock.mock.calls[0]![1] as RequestInit;
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type'])
      .toBe('application/x-www-form-urlencoded');
  });

  /* The refusal has to name the variables, because "ACLED needs a key" sends
     somebody looking for a key that does not exist. */
  it('refuses without credentials, naming both variables', async () => {
    await expect(acledAccessToken(env({}))).rejects.toThrow(/ACLED_USERNAME and ACLED_PASSWORD/);
    await expect(acledAccessToken(env({ ACLED_USERNAME: 'a@b.c' }))).rejects.toThrow(/ACLED_PASSWORD/);
    expect(fetchMock, 'dialled the vendor with nothing to send').not.toHaveBeenCalled();
  });

  /* invalid_grant for a wrong password, invalid_client for a mangled client_id.
     The body is the reason; the status alone sends nobody anywhere useful. */
  it('carries the vendor’s reason out of a rejection', async () => {
    fail(401, JSON.stringify({ error: 'invalid_grant', message: 'bad password' }));
    await expect(acledAccessToken(CREDS)).rejects.toThrow(/401[\s\S]*invalid_grant/);
  });

  it('names a body that is not JSON rather than parsing it blindly', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '<html>hi</html>' });
    await expect(acledAccessToken(CREDS)).rejects.toThrow(/not JSON/);
  });

  it('refuses a response with no access_token, saying which field was missing', async () => {
    ok({ refresh_token: 'R1', expires_in: 86400 });
    await expect(acledAccessToken(CREDS)).rejects.toThrow(/no access_token/);
  });
});

describe('what it does not do twice', () => {
  it('reuses a live token instead of re-exchanging', async () => {
    ok({ access_token: 'T1', refresh_token: 'R1', expires_in: 86400 });

    expect(await acledAccessToken(CREDS)).toBe('T1');
    expect(await acledAccessToken(CREDS)).toBe('T1');
    expect(await acledAccessToken(CREDS)).toBe('T1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  /* A cold start under concurrent lookups must make ONE exchange, not one per
     caller — the same reason the probe cache dedups in-flight requests. */
  it('shares one exchange between callers that arrive together', async () => {
    ok({ access_token: 'T1', expires_in: 86400 });

    const [a, b, c] = await Promise.all([
      acledAccessToken(CREDS), acledAccessToken(CREDS), acledAccessToken(CREDS),
    ]);

    expect([a, b, c]).toEqual(['T1', 'T1', 'T1']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not park a failure where the next caller would await it', async () => {
    fail(401, 'invalid_grant');
    await expect(acledAccessToken(CREDS)).rejects.toThrow();

    // The password was fixed; the very next call must try again.
    ok({ access_token: 'T2', expires_in: 86400 });
    expect(await acledAccessToken(CREDS)).toBe('T2');
  });
});

describe('renewal', () => {
  /* A refresh token outlives the access token by thirteen days, so most
     mornings that is the whole story and the password stays off the wire. */
  it('prefers the refresh token once it has one', async () => {
    ok({ access_token: 'T1', refresh_token: 'R1', expires_in: 1 }); // already inside the margin
    expect(await acledAccessToken(CREDS)).toBe('T1');

    ok({ access_token: 'T2', refresh_token: 'R2', expires_in: 86400 });
    expect(await acledAccessToken(CREDS)).toBe('T2');

    const form = formOf(1);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('R1');
    expect(form.get('password'), 'the password went back on the wire').toBeNull();
  });

  /* Expired, revoked, or the account's password changed. Falling back is the
     difference between one bad morning and a layer that stays dark until
     somebody restarts the process. */
  it('falls back to a full grant when the refresh is rejected', async () => {
    ok({ access_token: 'T1', refresh_token: 'R1', expires_in: 1 });
    await acledAccessToken(CREDS);

    fail(400, 'invalid_grant');                              // the refresh
    ok({ access_token: 'T3', refresh_token: 'R3', expires_in: 86400 }); // the password grant

    expect(await acledAccessToken(CREDS)).toBe('T3');
    expect(formOf(2).get('grant_type')).toBe('password');
  });

  /* Renewed a little early: a token that expires between the check and the
     vendor reading it is indistinguishable from a wrong one. */
  it('treats a nearly-expired token as expired', async () => {
    ok({ access_token: 'T1', expires_in: 60 }); // inside the 5-minute margin
    expect(await acledAccessToken(CREDS)).toBe('T1');

    ok({ access_token: 'T2', expires_in: 86400 });
    expect(await acledAccessToken(CREDS)).toBe('T2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('assumes the documented 24h when the vendor omits expires_in', async () => {
    ok({ access_token: 'T1' });
    expect(await acledAccessToken(CREDS)).toBe('T1');

    // Still good, so no second exchange.
    expect(await acledAccessToken(CREDS)).toBe('T1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the escape hatch', () => {
  it('uses a hand-pinned token and never dials out', async () => {
    expect(await acledAccessToken(env({ ...CREDS, ACLED_ACCESS_TOKEN: 'PINNED' } as Record<string,string>))).toBe('PINNED');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is ignored when blank, rather than sent as an empty bearer', async () => {
    ok({ access_token: 'T1', expires_in: 86400 });
    expect(await acledAccessToken(env({ ...CREDS, ACLED_ACCESS_TOKEN: '   ' } as Record<string,string>))).toBe('T1');
  });
});

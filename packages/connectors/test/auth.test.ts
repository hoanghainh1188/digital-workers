import { createVerify } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  accessToken,
  clearTokenCache,
  GOOGLE_TOKEN_URI,
  keyErrorFields,
  serviceAccountKey,
  signAssertion,
} from '../src/google-sheets/auth.ts';
import { TEST_PUBLIC_KEY as publicKey, TEST_KEY } from './keys.ts';

describe('service account auth (task 3.2)', () => {
  afterEach(() => clearTokenCache());

  it('signs an RS256 JWT that the public key verifies', () => {
    const jwt = signAssertion(TEST_KEY, 1_800_000_000);
    const [header = '', claims = '', signature = ''] = jwt.split('.');
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, signature, 'base64url')).toBe(true);
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: TEST_KEY.client_email,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: GOOGLE_TOKEN_URI,
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it('refuses another token_uri, naming the field only', () => {
    const parsed = serviceAccountKey.safeParse({
      ...TEST_KEY,
      token_uri: 'https://evil.example/token',
    });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(keyErrorFields(parsed.error)).toEqual(['token_uri']);
    expect(JSON.stringify(parsed.error.issues)).not.toContain('PRIVATE KEY');
    expect(JSON.stringify(parsed.error.issues)).not.toContain('evil.example');
  });

  it('names missing fields without repeating the key', () => {
    const { private_key: _k, ...rest } = TEST_KEY;
    const parsed = serviceAccountKey.safeParse({ ...rest, client_email: 'not-an-email' });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect([...keyErrorFields(parsed.error)].sort()).toEqual(['client_email', 'private_key']);
  });

  it('caches the token until 5 minutes before expiry; a refused key is auth_failed', async () => {
    let calls = 0;
    let now = 1_800_000_000_000;
    const ok = (async () => {
      calls += 1;
      return Response.json({ access_token: `t${calls}`, expires_in: 3600 });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    expect(await accessToken(TEST_KEY, { fetchFn: ok, signal, now: () => now })).toEqual({
      ok: true,
      token: 't1',
    });
    now += 50 * 60 * 1000;
    expect(await accessToken(TEST_KEY, { fetchFn: ok, signal, now: () => now })).toEqual({
      ok: true,
      token: 't1',
    });
    now += 6 * 60 * 1000;
    expect(await accessToken(TEST_KEY, { fetchFn: ok, signal, now: () => now })).toEqual({
      ok: true,
      token: 't2',
    });
    clearTokenCache();
    const refused = (async () =>
      Response.json({ error: 'invalid_grant' }, { status: 400 })) as typeof fetch;
    expect(await accessToken(TEST_KEY, { fetchFn: refused, signal })).toEqual({
      ok: false,
      code: 'auth_failed',
    });
  });
});

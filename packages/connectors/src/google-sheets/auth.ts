import { createHash, createSign } from 'node:crypto';
import { z } from 'zod';

/**
 * Google service-account authentication (design D2, 0.2 #207): a JWT signed with RS256 by
 * `node:crypto`, exchanged for an access token at Google's fixed token endpoint. No
 * `googleapis` (0.2 #214).
 */

export const GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token';
export const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/**
 * The JSON key a company pastes. `token_uri` must be Google's: the signed JWT is never sent
 * anywhere else. Unknown fields are dropped. Error messages name fields only.
 */
export const serviceAccountKey = z.object({
  type: z.literal('service_account'),
  project_id: z.string().trim().min(1).max(200),
  private_key_id: z.string().trim().min(1).max(200),
  private_key: z
    .string()
    .max(10_000)
    .refine((value) => value.includes('-----BEGIN PRIVATE KEY-----'), { message: 'invalid' }),
  client_email: z.string().trim().max(254).pipe(z.email()),
  token_uri: z.literal(GOOGLE_TOKEN_URI),
});
export type ServiceAccountKey = z.infer<typeof serviceAccountKey>;

/** Field names of a failed parse, never the values (spec "Lưu khoá sai định dạng"). */
export function keyErrorFields(error: z.ZodError): readonly string[] {
  return [...new Set(error.issues.map((issue) => issue.path.join('.') || '(root)'))];
}

const base64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url');

/** The signed assertion for `key`, valid one hour from `nowSeconds`. */
export function signAssertion(key: ServiceAccountKey, nowSeconds: number): string {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: key.private_key_id }));
  const claims = base64url(
    JSON.stringify({
      iss: key.client_email,
      scope: SHEETS_SCOPE,
      aud: GOOGLE_TOKEN_URI,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(key.private_key, 'base64url')}`;
}

export type TokenResult =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly code: 'auth_failed' | 'unavailable' };

interface CachedToken {
  readonly token: string;
  readonly expiresAt: number;
}

/** Tokens in process memory only (never stored, never logged), until 5 minutes before expiry. */
const cache = new Map<string, CachedToken>();
const EARLY_MS = 5 * 60 * 1000;

function cacheKey(key: ServiceAccountKey): string {
  // A new key of the same service account gets its own entry.
  return createHash('sha256')
    .update(`${key.client_email}\n${key.private_key_id}\n${key.private_key}`)
    .digest('hex');
}

/** Forgets every cached token (tests). */
export function clearTokenCache(): void {
  cache.clear();
}

/** An access token for `key`: cached, or fetched from Google. */
export async function accessToken(
  key: ServiceAccountKey,
  options: {
    readonly fetchFn: typeof fetch;
    readonly signal: AbortSignal;
    readonly now?: () => number;
  },
): Promise<TokenResult> {
  const now = options.now ?? Date.now;
  const id = cacheKey(key);
  const cached = cache.get(id);
  if (cached && cached.expiresAt - EARLY_MS > now()) return { ok: true, token: cached.token };
  let response: Response;
  try {
    response = await options.fetchFn(GOOGLE_TOKEN_URI, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signAssertion(key, Math.floor(now() / 1000)),
      }).toString(),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal.aborted) throw error;
    return { ok: false, code: 'unavailable' };
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    cache.delete(id);
    return { ok: false, code: 'auth_failed' };
  }
  if (!response.ok) return { ok: false, code: 'unavailable' };
  const body = z
    .object({ access_token: z.string().min(1), expires_in: z.number().positive() })
    .safeParse(await response.json().catch(() => null));
  if (!body.success) return { ok: false, code: 'unavailable' };
  cache.set(id, { token: body.data.access_token, expiresAt: now() + body.data.expires_in * 1000 });
  return { ok: true, token: body.data.access_token };
}

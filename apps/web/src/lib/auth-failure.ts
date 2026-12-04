import type { MessageKey } from '../i18n/vi.ts';

/**
 * Outcome of an account call (change fix-auth-error-messages, design D1):
 * - `refused`: the server answered 4xx;
 * - `server`: it answered 5xx (API down behind the proxy, …);
 * - `network`: no answer at all.
 */
export type AuthOutcome = 'ok' | 'refused' | 'server' | 'network';
export type AuthFailure = Exclude<AuthOutcome, 'ok'>;

/** What the Better Auth client resolves with: `error` is set on a 4xx / 5xx answer. */
type AuthResult = { readonly error?: { readonly status?: number } | null };

/** Classifies one failed or successful result; a missing or zero status counts as no answer. */
export function classifyAuthResult(result: AuthResult): AuthOutcome {
  const { error } = result;
  if (!error) return 'ok';
  const status = error.status ?? 0;
  if (status >= 500) return 'server';
  if (status >= 400) return 'refused';
  return 'network';
}

/** Runs `call`; a thrown error (fetch had no answer) is `network`. */
export async function classifyAuthCall(call: () => Promise<AuthResult>): Promise<AuthOutcome> {
  try {
    return classifyAuthResult(await call());
  } catch {
    return 'network';
  }
}

/** Message shown when signing out did not end the session (0.2 #205). */
export const SIGN_OUT_FAILURE_MESSAGE: Readonly<Record<AuthFailure, MessageKey>> = {
  network: 'shell.signOut.failed',
  refused: 'shell.signOut.refused',
  server: 'app.error.generic',
};

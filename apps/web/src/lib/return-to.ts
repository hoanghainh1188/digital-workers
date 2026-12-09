/**
 * Where to go after signing in (`/login?redirect=…`). Only a path on this site counts:
 * `//host`, `/\host`, full URLs and anything with control characters fall back to `/`,
 * so a crafted link cannot send the user to another site (open redirect).
 */
export function safeReturnPath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return '/';
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting control characters is the point
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return '/';
  return raw;
}

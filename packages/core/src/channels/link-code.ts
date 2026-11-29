import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * One-time link codes (change add-channel-telegram design D5, 0.2 #148). The code is derived
 * from the code row's id with HMAC, so it can be shown again while valid without being
 * stored; only `linkCodeHash(code)` is kept. 8 characters from 32 (no 0/O, 1/I) = 40 bits.
 */

export const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
export const LINK_CODES_PER_HOUR = 5;
export const LINK_WRONG_ATTEMPTS_PER_HOUR = 10;

/** A key for link codes only, derived from the platform master key (ENCRYPTION_KEY). */
export function deriveLinkKey(masterKey: Buffer): Buffer {
  return createHmac('sha256', masterKey).update('dw:channel-link-code:v1').digest();
}

/** The 8-character code for `codeId` under `key` (from `deriveLinkKey`). */
export function linkCodeFor(key: Buffer, codeId: string): string {
  const digest = createHmac('sha256', key).update(`channel-link:${codeId}`).digest();
  // 5 bytes = 40 bits = 8 symbols of 5 bits.
  let bits = 0n;
  for (const byte of digest.subarray(0, 5)) bits = (bits << 8n) | BigInt(byte);
  let code = '';
  for (let i = 7; i >= 0; i -= 1) {
    code += LINK_CODE_ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  }
  return code;
}

/** `ABCD-EFGH`, as the bot shows it. */
export function formatLinkCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** What a person typed → the 8-character code, or null if it cannot be one. */
export function normalizeLinkCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== 8) return null;
  for (const char of code) if (!LINK_CODE_ALPHABET.includes(char)) return null;
  return code;
}

export function linkCodeHash(code: string): Buffer {
  return createHash('sha256').update(`channel-link:${code}`).digest();
}

/** Constant-time comparison of a typed code with the one derived for a row. */
export function linkCodesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

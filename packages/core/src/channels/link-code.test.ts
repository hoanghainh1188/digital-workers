import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  formatLinkCode,
  LINK_CODE_ALPHABET,
  linkCodeFor,
  linkCodeHash,
  linkCodesEqual,
  normalizeLinkCode,
} from './link-code.ts';

const key = Buffer.alloc(32, 7);

describe('link codes (design D5, 0.2 #148)', () => {
  it('are 8 characters without 0, O, 1, I', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = linkCodeFor(key, randomUUID());
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect(LINK_CODE_ALPHABET).not.toMatch(/[01OI]/);
    }
  });

  it('the same row gives the same code again; another key or row does not', () => {
    const id = randomUUID();
    expect(linkCodeFor(key, id)).toBe(linkCodeFor(key, id));
    expect(linkCodeFor(Buffer.alloc(32, 8), id)).not.toBe(linkCodeFor(key, id));
    expect(linkCodeFor(key, randomUUID())).not.toBe(linkCodeFor(key, id));
  });

  it('is shown as ABCD-EFGH and read back however it was typed', () => {
    expect(formatLinkCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(normalizeLinkCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(normalizeLinkCode('ABCD EFGH')).toBe('ABCDEFGH');
    expect(normalizeLinkCode('ABCD-EFG0')).toBeNull();
    expect(normalizeLinkCode('ABC')).toBeNull();
  });

  it('hash and comparison', () => {
    expect(linkCodeHash('ABCDEFGH').equals(linkCodeHash('ABCDEFGH'))).toBe(true);
    expect(linkCodeHash('ABCDEFGH').equals(linkCodeHash('ABCDEFGJ'))).toBe(false);
    expect(linkCodesEqual('ABCDEFGH', 'ABCDEFGH')).toBe(true);
    expect(linkCodesEqual('ABCDEFGH', 'ABCDEFG')).toBe(false);
  });
});

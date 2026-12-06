import { describe, expect, it } from 'vitest';
import {
  deriveZaloConfirmKey,
  parseZaloApprovalCommand,
  ZALO_CONFIRM_WINDOW_MS,
  zaloConfirmCode,
  zaloConfirmCodeValid,
} from './zalo-approval.ts';

describe('parseZaloApprovalCommand', () => {
  it('reads the three forms', () => {
    expect(parseZaloApprovalCommand('1 K7Q2')).toEqual({ kind: 'ask_approve', code: 'K7Q2' });
    expect(parseZaloApprovalCommand('1 K7Q2 384')).toEqual({
      kind: 'approve',
      code: 'K7Q2',
      confirm: '384',
    });
    expect(parseZaloApprovalCommand('2 K7Q2')).toEqual({ kind: 'reject', code: 'K7Q2' });
  });

  it('ignores case and extra spaces', () => {
    expect(parseZaloApprovalCommand('  1   k7q2  ')).toEqual({ kind: 'ask_approve', code: 'K7Q2' });
    expect(parseZaloApprovalCommand('\t2 k7Q2\n')).toEqual({ kind: 'reject', code: 'K7Q2' });
    expect(parseZaloApprovalCommand('1 k7q2   007')).toEqual({
      kind: 'approve',
      code: 'K7Q2',
      confirm: '007',
    });
  });

  it.each([
    '1 K0Q2',
    '1 KOQ2',
    '1 K1Q2',
    '1 KIQ2',
    '3 K7Q2',
    '1K7Q2',
    '1 K7Q',
    '1 K7Q22',
    '1 K7Q2 38',
    '1 K7Q2 3845',
    '2 K7Q2 384',
    'đồng ý 1 K7Q2 nhé',
    'Anh xem giúp 1 ABCD rồi báo lại',
    '1 K7Q2.',
    '',
  ])('%j is an ordinary message', (text) => {
    expect(parseZaloApprovalCommand(text)).toBeNull();
  });
});

describe('confirm codes', () => {
  const key = deriveZaloConfirmKey(Buffer.alloc(32, 7));
  const base = { approvalId: 'a1', memberId: 'm1' };
  const at = 1_000 * ZALO_CONFIRM_WINDOW_MS + 10_000;
  const code = zaloConfirmCode(key, { ...base, atMs: at });

  it('is three digits and stable within a window', () => {
    expect(code).toMatch(/^\d{3}$/);
    expect(zaloConfirmCode(key, { ...base, atMs: at + 60_000 })).toBe(code);
  });

  it('accepts the current and the previous window only', () => {
    expect(zaloConfirmCodeValid(key, { ...base, confirm: code, atMs: at })).toBe(true);
    expect(
      zaloConfirmCodeValid(key, { ...base, confirm: code, atMs: at + ZALO_CONFIRM_WINDOW_MS }),
    ).toBe(true);
    expect(
      zaloConfirmCodeValid(key, { ...base, confirm: code, atMs: at + 2 * ZALO_CONFIRM_WINDOW_MS }),
    ).toBe(false);
  });

  it('rejects a wrong code, another member, another Approval and another key', () => {
    const wrong = String((Number(code) + 1) % 1000).padStart(3, '0');
    expect(zaloConfirmCodeValid(key, { ...base, confirm: wrong, atMs: at })).toBe(false);
    const ok = (input: { approvalId: string; memberId: string }, k = key) =>
      zaloConfirmCode(k, { ...input, atMs: at }) === code;
    // A collision on 1 000 codes is possible for one input; across several it is not.
    const others = [
      ok({ approvalId: 'a1', memberId: 'm2' }),
      ok({ approvalId: 'a1', memberId: 'm3' }),
      ok({ approvalId: 'a2', memberId: 'm1' }),
      ok({ approvalId: 'a3', memberId: 'm1' }),
      ok(base, deriveZaloConfirmKey(Buffer.alloc(32, 8))),
    ];
    expect(others.filter(Boolean).length).toBeLessThan(2);
    expect(
      zaloConfirmCodeValid(key, { approvalId: 'a1', memberId: 'm2', confirm: code, atMs: at }),
    ).toBe(zaloConfirmCode(key, { approvalId: 'a1', memberId: 'm2', atMs: at }) === code);
  });
});

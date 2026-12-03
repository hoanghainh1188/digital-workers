import { describe, expect, it } from 'vitest';
import { conditionMatches, conditionSchema } from './conditions.ts';

const ctx = { activeMemberEmails: new Set(['lan@gomanphu.vn']) };

describe('conditions (add-approval-inbox 3.2)', () => {
  it('external_recipient: an active member is inside, any other address (case-insensitive) is outside', () => {
    const condition = { kind: 'external_recipient' } as const;
    expect(conditionMatches(condition, { recipients: ['LAN@gomanphu.vn '] }, ctx)).toBe(false);
    expect(conditionMatches(condition, { recipients: ['minhphat.dl@gmail.com'] }, ctx)).toBe(true);
    // A locked member is not in the active set: their address counts as outside.
    expect(conditionMatches(condition, { recipients: ['duc@gomanphu.vn'] }, ctx)).toBe(true);
  });

  it('amount_gt is strictly greater: equal to the threshold does not match', () => {
    const condition = { kind: 'amount_gt', gtVnd: 50_000_000 } as const;
    expect(conditionMatches(condition, { amountVnd: 50_000_000 }, ctx)).toBe(false);
    expect(conditionMatches(condition, { amountVnd: 50_000_001 }, ctx)).toBe(true);
    expect(conditionMatches(condition, { amountVnd: null }, ctx)).toBe(false);
  });

  it('table compares names case-insensitively; always matches', () => {
    expect(
      conditionMatches(
        { kind: 'table', table: 'Công nợ đại lý' },
        { table: 'công nợ đại lý' },
        ctx,
      ),
    ).toBe(true);
    expect(conditionMatches({ kind: 'table', table: 'A' }, {}, ctx)).toBe(false);
    expect(conditionMatches({ kind: 'always' }, {}, ctx)).toBe(true);
  });

  it('refuses a non-integer threshold and unknown kinds', () => {
    expect(conditionSchema.safeParse({ kind: 'amount_gt', gtVnd: 1.5 }).success).toBe(false);
    expect(conditionSchema.safeParse({ kind: 'regex', value: '.*' }).success).toBe(false);
  });
});

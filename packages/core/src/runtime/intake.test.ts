import { describe, expect, it } from 'vitest';
import { evaluateIntake, fundsState, type IntakeSnapshot } from './intake.ts';

const base: IntakeSnapshot = {
  workerStatus: 'active',
  access: 'ok',
  balanceVnd: 50_000,
  monthSpendVnd: 10_000,
  monthlyBudgetVnd: 800_000,
};

describe('evaluateIntake (design D5)', () => {
  it('accepts an active worker with credit and budget left', () => {
    expect(evaluateIntake(base)).toEqual({ kind: 'accept' });
    expect(evaluateIntake({ ...base, workerStatus: 'probation' })).toEqual({ kind: 'accept' });
  });

  it('suspended and offboarded workers answer with a fixed notice', () => {
    expect(evaluateIntake({ ...base, workerStatus: 'suspended' })).toEqual({
      kind: 'notice',
      notice: 'worker_suspended',
    });
    expect(evaluateIntake({ ...base, workerStatus: 'offboarded' })).toEqual({
      kind: 'notice',
      notice: 'worker_offboarded',
    });
  });

  it('draft is refused (403), not answered', () => {
    expect(evaluateIntake({ ...base, workerStatus: 'draft', access: 'draft' })).toEqual({
      kind: 'refuse',
      access: 'draft',
    });
  });

  it('no credit (≤ 0) → credit notice (FR-13-04)', () => {
    expect(evaluateIntake({ ...base, balanceVnd: 0 })).toEqual({
      kind: 'notice',
      notice: 'credit_exhausted',
    });
    expect(evaluateIntake({ ...base, balanceVnd: -200 }).kind).toBe('notice');
  });

  it('spend ≥ budget → budget notice (#018); below → accept', () => {
    expect(evaluateIntake({ ...base, monthSpendVnd: 800_000 })).toEqual({
      kind: 'notice',
      notice: 'budget_exhausted',
    });
    expect(evaluateIntake({ ...base, monthSpendVnd: 799_999 })).toEqual({ kind: 'accept' });
  });

  it('access is checked before state: a stranger never learns the worker is suspended', () => {
    expect(evaluateIntake({ ...base, workerStatus: 'suspended', access: 'forbidden' })).toEqual({
      kind: 'refuse',
      access: 'forbidden',
    });
  });

  describe('on a chat app (channel real, change add-channel-telegram D7)', () => {
    const real = { ...base, channel: 'real' } as const;

    it('an active worker with an assigned member accepts', () => {
      expect(evaluateIntake(real)).toEqual({ kind: 'accept' });
    });

    it('a probation worker answers "web chat only", even to a tester (#146)', () => {
      expect(evaluateIntake({ ...real, workerStatus: 'probation', access: 'ok' })).toEqual({
        kind: 'notice',
        notice: 'worker_probation_web_only',
      });
      expect(evaluateIntake({ ...real, workerStatus: 'probation', access: 'not_tester' })).toEqual({
        kind: 'notice',
        notice: 'worker_probation_web_only',
      });
    });

    it('a draft worker answers "chưa bắt đầu làm việc"', () => {
      expect(evaluateIntake({ ...real, workerStatus: 'draft', access: 'draft' })).toEqual({
        kind: 'notice',
        notice: 'worker_draft',
      });
    });

    it('no access is a "chưa được giao việc" notice, before the worker state', () => {
      expect(evaluateIntake({ ...real, access: 'forbidden', workerStatus: 'suspended' })).toEqual({
        kind: 'notice',
        notice: 'not_assigned',
      });
    });

    it('suspended, no credit and no budget behave as in web chat', () => {
      expect(evaluateIntake({ ...real, workerStatus: 'suspended' })).toEqual({
        kind: 'notice',
        notice: 'worker_suspended',
      });
      expect(evaluateIntake({ ...real, balanceVnd: 0 })).toEqual({
        kind: 'notice',
        notice: 'credit_exhausted',
      });
    });
  });
});

describe('fundsState (change add-schedules D3)', () => {
  it('credit first, then budget, whatever the access or state', () => {
    expect(fundsState(base)).toBe('ok');
    expect(fundsState({ ...base, balanceVnd: 0, monthSpendVnd: 900_000 })).toBe('credit_exhausted');
    expect(fundsState({ ...base, monthSpendVnd: 800_000 })).toBe('budget_exhausted');
  });

  it('matches the money notice of evaluateIntake', () => {
    for (const money of [
      { balanceVnd: 0 },
      { balanceVnd: -5 },
      { monthSpendVnd: 800_000 },
      { monthSpendVnd: 799_999 },
    ]) {
      const snapshot = { ...base, ...money };
      const decision = evaluateIntake(snapshot);
      const funds = fundsState(snapshot);
      expect(decision).toEqual(
        funds === 'ok' ? { kind: 'accept' } : { kind: 'notice', notice: funds },
      );
    }
  });
});

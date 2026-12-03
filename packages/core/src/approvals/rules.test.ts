import { describe, expect, it } from 'vitest';
import { demoSend } from './actions.ts';
import {
  type ApprovalRule,
  canAddRule,
  checkRule,
  MAX_RULES_PER_WORKER,
  RULE_ERRORS,
  rulesInEffect,
} from './rules.ts';

const actions = [demoSend as never];

describe('approval rules (add-approval-inbox 3.3)', () => {
  it('adds the virtual mandatory rule "luôn luôn → người quản lý" when none is stored', () => {
    expect(rulesInEffect(actions, [])).toEqual([
      {
        id: null,
        actionKey: 'demo.send',
        condition: { kind: 'always' },
        approver: { kind: 'manager' },
        mandatory: true,
      },
    ]);
  });

  it('uses a stored mandatory rule instead of the virtual one, and drops rules of other actions', () => {
    const stored: ApprovalRule[] = [
      {
        id: 'r1',
        actionKey: 'demo.send',
        condition: { kind: 'external_recipient' },
        approver: { kind: 'owner_admin' },
        mandatory: true,
      },
      {
        id: 'r2',
        actionKey: 'sheets.write',
        condition: { kind: 'always' },
        approver: { kind: 'manager' },
        mandatory: true,
      },
    ];
    expect(rulesInEffect(actions, stored).map((rule) => rule.id)).toEqual(['r1']);
  });

  it('refuses a condition outside the action, and an unknown action', () => {
    const table = { kind: 'table', table: 'Công nợ' } as const;
    expect(
      checkRule(
        { actionKey: 'demo.send', condition: table, approver: { kind: 'manager' } },
        actions,
        { mandatory: false },
      ),
    ).toBe(RULE_ERRORS.conditionNotAllowed);
    expect(
      checkRule(
        { actionKey: 'email.send', condition: { kind: 'always' }, approver: { kind: 'manager' } },
        actions,
        { mandatory: false },
      ),
    ).toBe(RULE_ERRORS.unknownAction);
  });

  it('narrows the mandatory rule of a send-out action to external recipients, not to a threshold (#184)', () => {
    const base = { actionKey: 'demo.send', approver: { kind: 'manager' } } as const;
    expect(
      checkRule({ ...base, condition: { kind: 'external_recipient' } }, actions, {
        mandatory: true,
      }),
    ).toBeNull();
    expect(
      checkRule({ ...base, condition: { kind: 'amount_gt', gtVnd: 1 } }, actions, {
        mandatory: true,
      }),
    ).toBe(RULE_ERRORS.mandatoryConditionNotAllowed);
  });

  it('a write-data action keeps "luôn luôn" only for its mandatory rule', () => {
    const write = { ...demoSend, key: 'demo.write', mandatoryConditions: ['always'] } as never;
    expect(
      checkRule(
        {
          actionKey: 'demo.write',
          condition: { kind: 'external_recipient' },
          approver: { kind: 'manager' },
        },
        [write],
        { mandatory: true },
      ),
    ).toBe(RULE_ERRORS.mandatoryConditionNotAllowed);
  });

  it('allows at most 20 rules per worker', () => {
    expect(canAddRule(MAX_RULES_PER_WORKER - 1)).toBe(true);
    expect(canAddRule(MAX_RULES_PER_WORKER)).toBe(false);
  });
});

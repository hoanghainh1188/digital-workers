import { describe, expect, it } from 'vitest';
import { demoSend } from './actions.ts';
import { evaluate } from './evaluate.ts';
import type { ApprovalRule } from './rules.ts';

const action = demoSend as never;
const ctx = { activeMemberEmails: new Set(['lan@gomanphu.vn']) };
const active = { status: 'active' } as const;
const outside = { to: 'minhphat.dl@gmail.com', subject: 'Báo giá', body: 'Gửi anh Phát' };
const inside = { ...outside, to: 'lan@gomanphu.vn' };

const mandatoryExternal: ApprovalRule = {
  id: 'm1',
  actionKey: 'demo.send',
  condition: { kind: 'external_recipient' },
  approver: { kind: 'manager' },
  mandatory: true,
};
const threshold: ApprovalRule = {
  id: 't1',
  actionKey: 'demo.send',
  condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
  approver: { kind: 'owner_admin' },
  mandatory: false,
};

describe('evaluate (add-approval-inbox 3.4)', () => {
  it('active worker, nobody edited the rules: the virtual mandatory rule asks the manager', () => {
    const groups = evaluate(action, inside, active, [], ctx);
    expect(groups.map((group) => group.approver)).toEqual([{ kind: 'manager' }]);
    expect(groups[0]?.reasons[0]).toMatchObject({ kind: 'rule', ruleId: null, mandatory: true });
  });

  it('"Người nhận trong công ty": an active member\'s address needs no approval', () => {
    expect(evaluate(action, inside, active, [mandatoryExternal], ctx)).toEqual([]);
  });

  it('"Người nhận ngoài công ty": the manager must approve', () => {
    expect(
      evaluate(action, outside, active, [mandatoryExternal], ctx).map((group) => group.approver),
    ).toEqual([{ kind: 'manager' }]);
  });

  it('"Ngưỡng số": exactly the threshold does not match', () => {
    const groups = evaluate(
      action,
      { ...inside, amountVnd: 50_000_000 },
      active,
      [mandatoryExternal, threshold],
      ctx,
    );
    expect(groups).toEqual([]);
  });

  it('"Quy tắc bắt buộc và quy tắc ngưỡng": both groups are required', () => {
    const groups = evaluate(
      action,
      { ...outside, amountVnd: 80_000_000 },
      active,
      [mandatoryExternal, threshold],
      ctx,
    );
    expect(groups.map((group) => group.approver)).toEqual([
      { kind: 'manager' },
      { kind: 'owner_admin' },
    ]);
  });

  it('two rules with the same approver make one group with both reasons', () => {
    const second: ApprovalRule = { ...threshold, id: 't2', approver: { kind: 'manager' } };
    const groups = evaluate(
      action,
      { ...outside, amountVnd: 80_000_000 },
      active,
      [mandatoryExternal, second],
      ctx,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]?.reasons).toHaveLength(2);
  });

  it('draft and probation: the manager approves every action, whatever the rules (#183)', () => {
    for (const status of ['draft', 'probation'] as const) {
      expect(evaluate(action, inside, { status }, [mandatoryExternal], ctx)).toEqual([
        { approver: { kind: 'manager' }, reasons: [{ kind: 'probation' }] },
      ]);
    }
  });
});

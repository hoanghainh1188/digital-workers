import { describe, expect, it } from 'vitest';
import { type GroupFacts, isEligible, resolveGroup } from './eligibility.ts';

const lan = { memberId: 'lan', role: 'member', status: 'active' } as const;
const viet = { memberId: 'viet', role: 'manager', status: 'active' } as const;
const owner = { memberId: 'owner', role: 'owner', status: 'active' } as const;
const admin = { memberId: 'admin', role: 'admin', status: 'active' } as const;
const facts = (managerMemberId: string | null, extra: Partial<GroupFacts> = {}): GroupFacts => ({
  managerMemberId,
  departmentHeadId: 'viet',
  activeMemberIds: new Set(['lan', 'viet', 'owner', 'admin']),
  ...extra,
});

describe('eligibility (add-approval-inbox 3.5)', () => {
  it('"Người quản lý đổi trong lúc chờ": the new manager may approve, the old one may not', () => {
    const now = facts('viet');
    expect(isEligible(viet, { kind: 'manager' }, now)).toBe(true);
    expect(isEligible(lan, { kind: 'manager' }, now)).toBe(false);
  });

  it('"Owner bấm việc của người quản lý": Owner / Admin do not stand in (#177)', () => {
    expect(isEligible(owner, { kind: 'manager' }, facts('lan'))).toBe(false);
    expect(isEligible(admin, { kind: 'manager' }, facts('lan'))).toBe(false);
  });

  it('"Worker chưa có người quản lý": the group becomes Owner hoặc Admin (#175)', () => {
    expect(resolveGroup({ kind: 'manager' }, facts(null))).toEqual({ kind: 'owner_admin' });
    expect(isEligible(owner, { kind: 'manager' }, facts(null))).toBe(true);
    expect(isEligible(lan, { kind: 'manager' }, facts(null))).toBe(false);
  });

  it('a locked manager or chosen member leaves the group to Owner / Admin', () => {
    const locked = facts('lan', { activeMemberIds: new Set(['viet', 'owner', 'admin']) });
    expect(resolveGroup({ kind: 'manager' }, locked)).toEqual({ kind: 'owner_admin' });
    expect(resolveGroup({ kind: 'member', memberId: 'lan' }, locked)).toEqual({
      kind: 'owner_admin',
    });
  });

  it('a locked member is never eligible, even as Owner', () => {
    expect(isEligible({ ...owner, status: 'locked' }, { kind: 'owner_admin' }, facts('lan'))).toBe(
      false,
    );
  });

  it('department head and a specific member', () => {
    expect(isEligible(viet, { kind: 'department_head' }, facts('lan'))).toBe(true);
    expect(isEligible(lan, { kind: 'member', memberId: 'lan' }, facts('viet'))).toBe(true);
    expect(isEligible(viet, { kind: 'member', memberId: 'lan' }, facts('viet'))).toBe(false);
  });
});

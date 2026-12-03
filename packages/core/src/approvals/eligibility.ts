import type { Role } from '../access/permissions.ts';
import type { Approver } from './rules.ts';

/**
 * Who belongs to an approver group, read **when someone clicks** (change add-approval-inbox
 * D4): the manager or head as they are now. An empty group (no manager, no head, the chosen
 * member locked) falls back to Owner / Admin (0.2 #175). Owner / Admin never stand in for a
 * group that has someone (0.2 #177).
 */
export interface GroupFacts {
  /** The worker's manager now (may be locked). */
  readonly managerMemberId: string | null;
  /** The active head of the worker's department now. */
  readonly departmentHeadId: string | null;
  /** Active members of the company. */
  readonly activeMemberIds: ReadonlySet<string>;
}

export interface ApprovalActor {
  readonly memberId: string;
  readonly role: Role;
  readonly status: 'active' | 'locked';
}

/** The group as it stands now: an empty group becomes "Owner hoặc Admin". */
export function resolveGroup(approver: Approver, facts: GroupFacts): Approver {
  const active = (id: string | null) => id !== null && facts.activeMemberIds.has(id);
  switch (approver.kind) {
    case 'manager':
      return active(facts.managerMemberId) ? approver : { kind: 'owner_admin' };
    case 'department_head':
      return active(facts.departmentHeadId) ? approver : { kind: 'owner_admin' };
    case 'member':
      return active(approver.memberId) ? approver : { kind: 'owner_admin' };
    case 'owner_admin':
      return approver;
  }
}

export function isEligible(actor: ApprovalActor, approver: Approver, facts: GroupFacts): boolean {
  if (actor.status !== 'active' || !facts.activeMemberIds.has(actor.memberId)) return false;
  const group = resolveGroup(approver, facts);
  switch (group.kind) {
    case 'manager':
      return actor.memberId === facts.managerMemberId;
    case 'department_head':
      return actor.memberId === facts.departmentHeadId;
    case 'member':
      return actor.memberId === group.memberId;
    case 'owner_admin':
      return actor.role === 'owner' || actor.role === 'admin';
  }
}

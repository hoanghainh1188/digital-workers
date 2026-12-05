import { actionByKey, summarizePayload } from '@dw/connectors';
import { type ApprovalActor, type GroupFacts, isEligible } from '@dw/core';
import {
  type ApprovalRow,
  type ApprovalVia,
  approvalActor,
  approvalById,
  type CompanyTx,
  type DecideOutcome,
  decideApproval,
  finishedApprovalsOf,
  memberNames,
  openApprovalsAssignedBy,
  type PageCursor,
  pendingApprovals,
  type RequirementRow,
  requirementApprover,
  requirementsOf,
  taskUserMessages,
  type WorkerApprovalFacts,
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalQueue } from '@dw/db/queue';
import { z } from 'zod';

/**
 * The approval inbox (change add-approval-inbox D12, spec approval-inbox). "Chờ tôi duyệt" is
 * computed in code with the same `isEligible` as a click (D4): what you see is what you may do.
 */

export const INBOX_BOXES = ['to_me', 'mine', 'done'] as const;
export type InboxBox = (typeof INBOX_BOXES)[number];
export const PAGE_SIZE = 50;

export const approveBody = z.strictObject({
  edited: z.record(z.string(), z.unknown()).optional(),
});
export const rejectBody = z.strictObject({
  reason: z.string().trim().max(500).optional(),
});

interface Person {
  readonly id: string;
  readonly name: string;
}

export interface ApprovalListItem {
  readonly id: string;
  readonly code: string;
  readonly status: ApprovalRow['status'];
  readonly worker: Person;
  readonly assigner: Person | null;
  readonly actionKey: string;
  readonly actionLabel: string;
  readonly summary: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly reminded: boolean;
  readonly decidedAt: string | null;
  /** Approved after the approver edited the content ("Đồng ý sau khi sửa"). */
  readonly edited: boolean;
}

export interface ApprovalGroupView {
  readonly approver: ReturnType<typeof requirementApprover>;
  readonly reasons: unknown;
  readonly decision: RequirementRow['decision'];
  readonly decidedBy: Person | null;
  readonly decidedAt: string | null;
  readonly via: ApprovalVia | null;
}

export interface ApprovalDetail extends ApprovalListItem {
  readonly groups: readonly ApprovalGroupView[];
  /** What the assigner asked (their messages of the Task). */
  readonly request: readonly string[];
  readonly proposedPayload: unknown;
  readonly approvedPayload: unknown;
  readonly editable: readonly string[];
  readonly rejectReason: string | null;
  readonly resultText: string | null;
  readonly canDecide: boolean;
  /** Edit only while no group has approved (0.2 #193). */
  readonly canEdit: boolean;
}

/** Facts per worker, read once per request. */
function factsCache(tx: CompanyTx) {
  const cache = new Map<string, Promise<WorkerApprovalFacts | null>>();
  return (workerId: string) => {
    let found = cache.get(workerId);
    if (!found) {
      found = workerApprovalFacts(tx, workerId);
      cache.set(workerId, found);
    }
    return found;
  };
}

function mayDecide(
  actor: ApprovalActor,
  approval: ApprovalRow,
  requirements: readonly RequirementRow[],
  facts: GroupFacts | null,
): boolean {
  if (approval.status !== 'pending' || !facts) return false;
  return requirements.some(
    (row) => row.decision === null && isEligible(actor, requirementApprover(row), facts),
  );
}

async function items(tx: CompanyTx, rows: readonly ApprovalRow[]): Promise<ApprovalListItem[]> {
  const facts = factsCache(tx);
  const workerNames = new Map<string, string>();
  for (const row of rows)
    workerNames.set(row.workerId, (await facts(row.workerId))?.workerName ?? '');
  const names = await memberNames(
    tx,
    rows.map((row) => row.assignerMemberId).filter((id): id is string => id !== null),
  );
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    status: row.status,
    worker: { id: row.workerId, name: workerNames.get(row.workerId) ?? '' },
    assigner: row.assignerMemberId
      ? { id: row.assignerMemberId, name: names[row.assignerMemberId] ?? '' }
      : null,
    actionKey: row.actionKey,
    actionLabel: actionByKey(row.actionKey)?.label ?? row.actionKey,
    summary: summarizePayload(row.actionKey, row.approvedPayload ?? row.proposedPayload),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    reminded: row.remindedAt !== null,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    edited:
      row.approvedPayload !== null &&
      JSON.stringify(row.approvedPayload) !== JSON.stringify(row.proposedPayload),
  }));
}

/** Pending approvals the member may decide now, nearest deadline first. */
async function waitingForMe(tx: CompanyTx, memberId: string): Promise<ApprovalRow[]> {
  const actor = await approvalActor(tx, memberId);
  if (actor?.status !== 'active') return [];
  const pending = await pendingApprovals(tx);
  const requirements = await requirementsOf(
    tx,
    pending.map((row) => row.id),
  );
  const facts = factsCache(tx);
  const mine: ApprovalRow[] = [];
  for (const row of pending) {
    const own = requirements.filter((requirement) => requirement.approvalId === row.id);
    if (mayDecide(actor, row, own, await facts(row.workerId))) mine.push(row);
  }
  return mine;
}

export function encodeCursor(row: ApprovalRow): string {
  return Buffer.from(`${(row.decidedAt ?? row.createdAt).toISOString()}|${row.id}`).toString(
    'base64url',
  );
}

export function decodeCursor(value: string | undefined): PageCursor | null {
  if (!value) return null;
  const [at, id] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const date = new Date(at ?? '');
  if (Number.isNaN(date.getTime()) || !z.uuid().safeParse(id).success) return null;
  return { at: date, id: id ?? '' };
}

export async function listInbox(
  tx: CompanyTx,
  memberId: string,
  box: InboxBox,
  cursor: PageCursor | null,
): Promise<{ items: ApprovalListItem[]; nextCursor: string | null }> {
  if (box === 'to_me')
    return { items: await items(tx, await waitingForMe(tx, memberId)), nextCursor: null };
  if (box === 'mine') {
    return {
      items: await items(tx, await openApprovalsAssignedBy(tx, memberId, PAGE_SIZE)),
      nextCursor: null,
    };
  }
  const rows = await finishedApprovalsOf(tx, memberId, { cursor, limit: PAGE_SIZE + 1 });
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: await items(tx, page),
    nextCursor: rows.length > PAGE_SIZE && last ? encodeCursor(last) : null,
  };
}

export async function countWaiting(tx: CompanyTx, memberId: string): Promise<number> {
  return (await waitingForMe(tx, memberId)).length;
}

/**
 * Details for an approver of a group (as now), the assigner or someone who decided; null for
 * anybody else — Owner / Admin included (0.2 #190) — so the route answers 404.
 */
export async function approvalDetail(
  tx: CompanyTx,
  memberId: string,
  id: string,
): Promise<ApprovalDetail | null> {
  const approval = await approvalById(tx, id);
  const actor = await approvalActor(tx, memberId);
  if (!approval || !actor) return null;
  const requirements = await requirementsOf(tx, [approval.id]);
  const facts = await workerApprovalFacts(tx, approval.workerId);
  const related =
    approval.assignerMemberId === memberId ||
    requirements.some(
      (row) =>
        row.decidedByMemberId === memberId ||
        (facts !== null && isEligible(actor, requirementApprover(row), facts)),
    );
  if (!related) return null;
  const [item] = await items(tx, [approval]);
  if (!item) return null;
  const deciders = await memberNames(
    tx,
    requirements
      .map((row) => row.decidedByMemberId)
      .filter((value): value is string => value !== null),
  );
  const canDecide = mayDecide(actor, approval, requirements, facts);
  const request = (await taskUserMessages(tx, approval.taskId)).map((message) => message.content);
  return {
    ...item,
    groups: requirements.map((row) => ({
      approver: requirementApprover(row),
      reasons: row.reasons,
      decision: row.decision,
      decidedBy: row.decidedByMemberId
        ? { id: row.decidedByMemberId, name: deciders[row.decidedByMemberId] ?? '' }
        : null,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      via: row.via,
    })),
    request,
    proposedPayload: approval.proposedPayload,
    approvedPayload: approval.approvedPayload,
    editable: actionByKey(approval.actionKey)?.editable ?? [],
    rejectReason: approval.rejectReason,
    resultText: approval.resultText,
    canDecide,
    canEdit: canDecide && !requirements.some((row) => row.decision === 'approved'),
  };
}

export function decide(
  tx: CompanyTx,
  input: {
    readonly approvalId: string;
    readonly memberId: string;
    readonly decision: 'approve' | 'reject';
    readonly via: ApprovalVia;
    readonly edited?: Readonly<Record<string, unknown>> | null;
    readonly reason?: string | null;
  },
  queue: ApprovalQueue,
): Promise<DecideOutcome> {
  return decideApproval(tx, input, { queue });
}

/** HTTP status and code of a decision that was not recorded. */
export function decideFailure(outcome: Exclude<DecideOutcome, { kind: 'recorded' }>): {
  status: 400 | 403 | 404 | 409;
  code: string;
  details?: unknown;
} {
  switch (outcome.kind) {
    case 'not_found':
      return { status: 404, code: 'NOT_FOUND' };
    case 'already_decided':
      return { status: 409, code: 'ALREADY_DECIDED' };
    case 'forbidden':
      return { status: 403, code: 'NOT_AN_APPROVER' };
    case 'edit_locked':
      return { status: 409, code: 'EDIT_LOCKED' };
    case 'edit_needs_other':
      return { status: 409, code: 'EDIT_NEEDS_OTHER_APPROVER' };
    case 'edit_invalid':
      return {
        status: 400,
        code: 'VALIDATION_ERROR',
        details: outcome.fields.map((path) => ({ path, message: 'invalid' })),
      };
  }
}

import type { Approver, Condition } from '@dw/core/approvals';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api.ts';

/**
 * Approval inbox and approval rules data layer (change add-approval-inbox, tasks 7–8).
 * Shapes mirror apps/api/src/approvals/inbox.ts and rules.ts.
 */

export const INBOX_BOXES = ['to_me', 'mine', 'done'] as const;
export type InboxBox = (typeof INBOX_BOXES)[number];

export type ApprovalStatus =
  | 'pending'
  | 'approved'
  | 'executing'
  | 'done'
  | 'failed'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export type ApprovalVia = 'web' | 'telegram' | 'web_chat' | 'zalo';

export interface PersonRef {
  readonly id: string;
  readonly name: string;
}

export interface ApprovalListItem {
  readonly id: string;
  readonly code: string;
  readonly status: ApprovalStatus;
  readonly worker: PersonRef;
  readonly assigner: PersonRef | null;
  readonly actionKey: string;
  readonly actionLabel: string;
  readonly summary: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly reminded: boolean;
  readonly decidedAt: string | null;
  /** Approved after the approver edited it ("Đồng ý sau khi sửa"). */
  readonly edited: boolean;
}

export type ApprovalReason =
  | { readonly kind: 'probation' }
  | {
      readonly kind: 'rule';
      readonly ruleId: string | null;
      readonly condition: Condition;
      readonly mandatory: boolean;
    };

export interface ApprovalGroup {
  readonly approver: Approver;
  readonly reasons: unknown;
  readonly decision: 'approved' | 'rejected' | null;
  readonly decidedBy: PersonRef | null;
  readonly decidedAt: string | null;
  readonly via: ApprovalVia | null;
}

export interface ApprovalDetail extends ApprovalListItem {
  readonly groups: readonly ApprovalGroup[];
  readonly request: readonly string[];
  readonly proposedPayload: unknown;
  readonly approvedPayload: unknown;
  readonly editable: readonly string[];
  readonly rejectReason: string | null;
  readonly resultText: string | null;
  readonly canDecide: boolean;
  readonly canEdit: boolean;
}

export interface ApprovalPage {
  readonly items: readonly ApprovalListItem[];
  readonly nextCursor: string | null;
}

export interface RuleView {
  readonly id: string;
  readonly actionKey: string;
  readonly condition: Condition;
  readonly approver: Approver;
  readonly mandatory: boolean;
  readonly virtual: boolean;
  readonly sentence: string;
}

export interface ActionView {
  readonly key: string;
  readonly label: string;
  readonly risk: 'high' | 'normal';
  readonly conditions: readonly Condition['kind'][];
  readonly mandatoryConditions: readonly Condition['kind'][];
}

export interface WorkerRules {
  readonly rules: readonly RuleView[];
  readonly actions: readonly ActionView[];
  readonly canManage: boolean;
  readonly workerStatus: string;
}

/** The inbox refreshes on its own (spec "Bấm ở nơi khác": within 30 seconds). */
export { MAX_RULES_PER_WORKER } from '@dw/core/approvals';

export const APPROVAL_REFRESH_MS = 30_000;
/** The deadline of a pending approval (design D6). */
export const APPROVAL_TTL_HOURS = 72;
export const APPROVAL_REMIND_HOURS = 24;

export const approvalsQuery = (box: InboxBox) =>
  queryOptions({
    queryKey: ['approvals', 'list', box],
    queryFn: () => api<ApprovalPage>(`/api/approvals?box=${box}`),
    refetchInterval: APPROVAL_REFRESH_MS,
    refetchOnWindowFocus: true,
  });

export const approvalCountQuery = queryOptions({
  queryKey: ['approvals', 'count'],
  queryFn: () => api<{ count: number }>('/api/approvals/count'),
  refetchInterval: APPROVAL_REFRESH_MS,
  refetchOnWindowFocus: true,
});

export const approvalQuery = (id: string) =>
  queryOptions({
    queryKey: ['approvals', 'detail', id],
    queryFn: () => api<ApprovalDetail>(`/api/approvals/${encodeURIComponent(id)}`),
    refetchInterval: APPROVAL_REFRESH_MS,
    refetchOnWindowFocus: true,
  });

export const workerRulesQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['approval-rules', workerId],
    queryFn: () => api<WorkerRules>(`/api/workers/${encodeURIComponent(workerId)}/approval-rules`),
  });

export function fetchMoreApprovals(box: InboxBox, cursor: string): Promise<ApprovalPage> {
  return api<ApprovalPage>(`/api/approvals?box=${box}&cursor=${encodeURIComponent(cursor)}`);
}

type Decision =
  | { readonly kind: 'approve'; readonly edited?: Record<string, unknown> }
  | { readonly kind: 'reject'; readonly reason?: string };

/** Đồng ý / Từ chối; refreshes every approval view (lists, count, detail, chat cards). */
export function useDecideApproval(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (decision: Decision) =>
      api<{ id: string; status: ApprovalStatus }>(
        `/api/approvals/${encodeURIComponent(id)}/${decision.kind}`,
        {
          method: 'POST',
          body:
            decision.kind === 'approve'
              ? decision.edited
                ? { edited: decision.edited }
                : {}
              : decision.reason
                ? { reason: decision.reason }
                : {},
        },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['approvals'] }),
  });
}

export type RuleBody = { condition: Condition; approver: Approver; actionKey?: string };

/** Add (no ruleId), change (ruleId) or delete (`remove`) a rule of a worker. */
export function useRuleMutation(workerId: string) {
  const queryClient = useQueryClient();
  const base = `/api/workers/${encodeURIComponent(workerId)}/approval-rules`;
  return useMutation({
    mutationFn: (
      input:
        | { readonly kind: 'create'; readonly body: Required<RuleBody> }
        | { readonly kind: 'update'; readonly ruleId: string; readonly body: RuleBody }
        | { readonly kind: 'remove'; readonly ruleId: string },
    ) => {
      if (input.kind === 'create') return api(base, { method: 'POST', body: input.body });
      const path = `${base}/${encodeURIComponent(input.ruleId)}`;
      if (input.kind === 'remove') return api(path, { method: 'DELETE' });
      return api(path, {
        method: 'PATCH',
        body: { condition: input.body.condition, approver: input.body.approver },
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['approval-rules', workerId] }),
  });
}

/* ---------- pure helpers (unit-tested) ---------- */

const HOUR = 3_600_000;

export interface TimeLeft {
  readonly days: number;
  readonly hours: number;
  readonly minutes: number;
  readonly expired: boolean;
}

/** Time until `expiresAt`, split for "Còn 1 ngày 20 giờ". */
export function timeLeft(expiresAt: string, now: number = Date.now()): TimeLeft {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return { days: 0, hours: 0, minutes: 0, expired: true };
  const totalMinutes = Math.floor(ms / 60_000);
  return {
    days: Math.floor(totalMinutes / (24 * 60)),
    hours: Math.floor((totalMinutes % (24 * 60)) / 60),
    minutes: totalMinutes % 60,
    expired: false,
  };
}

/** Hours already waited of the 72, clamped to [0, 72]. */
export function hoursWaited(createdAt: string, now: number = Date.now()): number {
  const hours = (now - new Date(createdAt).getTime()) / HOUR;
  return Math.min(APPROVAL_TTL_HOURS, Math.max(0, hours));
}

/** Width of the deadline bar, 0–100. */
export function clockPercent(createdAt: string, now: number = Date.now()): number {
  return Math.round((hoursWaited(createdAt, now) / APPROVAL_TTL_HOURS) * 1000) / 10;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Only the editable fields that differ from the worker's version (sent as `edited`). */
export function editedFields(
  original: Readonly<Record<string, unknown>>,
  draft: Readonly<Record<string, unknown>>,
  editable: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    editable
      .filter((field) => field in draft && !same(draft[field], original[field]))
      .map((field) => [field, draft[field]]),
  );
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export type Outcome =
  | 'approved'
  | 'edited'
  | 'failed'
  | 'rejected'
  | 'expired'
  | 'cancelled'
  | 'pending';

/** One word for the "Đã xử lý" table. Approved and later states read as approved. */
export function outcomeOf(item: {
  readonly status: ApprovalStatus;
  readonly edited: boolean;
}): Outcome {
  switch (item.status) {
    case 'approved':
    case 'executing':
    case 'done':
      return item.edited ? 'edited' : 'approved';
    case 'failed':
    case 'rejected':
    case 'expired':
    case 'cancelled':
    case 'pending':
      return item.status;
  }
}

/** The group the viewer approved or rejected, if any (the "Bạn đã đồng ý trên …" line). */
export function myDecision(
  groups: readonly ApprovalGroup[],
  memberId: string | null | undefined,
): ApprovalGroup | null {
  if (!memberId) return null;
  return groups.find((group) => group.decision && group.decidedBy?.id === memberId) ?? null;
}

/** Reasons of a group, read defensively (the API sends them as stored JSON). */
export function groupReasons(group: ApprovalGroup): ApprovalReason[] {
  if (!Array.isArray(group.reasons)) return [];
  return group.reasons.filter((reason): reason is ApprovalReason => {
    const record = asRecord(reason);
    return (
      record?.kind === 'probation' || (record?.kind === 'rule' && !!asRecord(record.condition))
    );
  });
}

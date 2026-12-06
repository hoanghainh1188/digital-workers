import { createHash, randomInt } from 'node:crypto';
import {
  type ApprovalActor,
  type ApprovalRule,
  type Approver,
  type ConditionContext,
  conditionSchema,
  type GroupFacts,
  isEligible,
  type RequiredGroup,
  type RuleInput,
} from '@dw/core';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { type ChatAppKind, identityScope } from './chat-identity.ts';
import type { Database } from './client.ts';
import {
  approvalNotifications,
  approvalRequirements,
  approvalRules,
  approvals,
} from './schema/approvals.ts';
import { channelIdentities, workerChannels, zaloConfirmFailures } from './schema/channels.ts';
import { taskMessages, tasks } from './schema/tasks.ts';
import { memberProfiles, members } from './schema/tenancy.ts';
import { workers } from './schema/workers.ts';
import { type CompanyTx, isUniqueViolation } from './tenancy.ts';

/**
 * Approvals in the database (change add-approval-inbox D2, D5, D9, D13). Everything runs
 * inside `withCompany`; the sweep and the 90-day clean-up go through SECURITY DEFINER
 * functions of migration 0012. Times come from PostgreSQL.
 */

export type ApprovalRow = typeof approvals.$inferSelect;
export type ApprovalStatus = ApprovalRow['status'];
export type RequirementRow = typeof approvalRequirements.$inferSelect;
export type ApprovalNoticeRow = typeof approvalNotifications.$inferSelect;
export type ApprovalVia = NonNullable<RequirementRow['via']>;

/** Statuses that still lead to the action being done (dedupe, worker suspended…). */
export const OPEN_APPROVAL_STATUSES = ['pending', 'approved', 'executing'] as const;
export const FINAL_APPROVAL_STATUSES = [
  'done',
  'failed',
  'rejected',
  'expired',
  'cancelled',
] as const;

// ── Rules ───────────────────────────────────────────────────────────────────

type RuleRow = typeof approvalRules.$inferSelect;
export type StoredRule = ApprovalRule & { readonly id: string; readonly updatedAt: Date };

export function toApprover(kind: RuleRow['approverKind'], memberId: string | null): Approver {
  return kind === 'member' ? { kind, memberId: memberId ?? '' } : { kind };
}

function approverColumns(approver: Approver) {
  return {
    approverKind: approver.kind,
    approverMemberId: approver.kind === 'member' ? approver.memberId : null,
  };
}

function toRule(row: RuleRow): StoredRule {
  return {
    id: row.id,
    actionKey: row.actionKey,
    // Stored only after Zod; a row that no longer parses is a bug, not user input.
    condition: conditionSchema.parse(row.condition),
    approver: toApprover(row.approverKind, row.approverMemberId),
    mandatory: row.mandatory,
    updatedAt: row.updatedAt,
  };
}

export async function listApprovalRules(tx: CompanyTx, workerId: string): Promise<StoredRule[]> {
  const rows = await tx
    .select()
    .from(approvalRules)
    .where(eq(approvalRules.workerId, workerId))
    .orderBy(desc(approvalRules.mandatory), asc(approvalRules.createdAt), asc(approvalRules.id));
  return rows.map(toRule);
}

export async function approvalRuleById(
  tx: CompanyTx,
  workerId: string,
  ruleId: string,
): Promise<StoredRule | null> {
  const [row] = await tx
    .select()
    .from(approvalRules)
    .where(and(eq(approvalRules.id, ruleId), eq(approvalRules.workerId, workerId)));
  return row ? toRule(row) : null;
}

export async function mandatoryRuleFor(
  tx: CompanyTx,
  workerId: string,
  actionKey: string,
): Promise<StoredRule | null> {
  const [row] = await tx
    .select()
    .from(approvalRules)
    .where(
      and(
        eq(approvalRules.workerId, workerId),
        eq(approvalRules.actionKey, actionKey),
        eq(approvalRules.mandatory, true),
      ),
    );
  return row ? toRule(row) : null;
}

export async function insertApprovalRule(
  tx: CompanyTx,
  rule: {
    readonly workerId: string;
    readonly input: RuleInput;
    readonly mandatory: boolean;
    readonly createdByMemberId: string;
  },
): Promise<StoredRule> {
  const [row] = await tx
    .insert(approvalRules)
    .values({
      companyId: sql`app.current_company_id()`,
      workerId: rule.workerId,
      actionKey: rule.input.actionKey,
      condition: rule.input.condition,
      ...approverColumns(rule.input.approver),
      mandatory: rule.mandatory,
      createdByMemberId: rule.createdByMemberId,
    })
    .returning();
  if (!row) throw new Error('approval rule not inserted');
  return toRule(row);
}

export async function updateApprovalRule(
  tx: CompanyTx,
  ruleId: string,
  input: Pick<RuleInput, 'condition' | 'approver'>,
): Promise<StoredRule | null> {
  const [row] = await tx
    .update(approvalRules)
    .set({ condition: input.condition, ...approverColumns(input.approver), updatedAt: sql`now()` })
    .where(eq(approvalRules.id, ruleId))
    .returning();
  return row ? toRule(row) : null;
}

/** Deletes a rule that is not mandatory (mandatory rules are never deleted, 0.2 #184). */
export async function deleteApprovalRule(tx: CompanyTx, ruleId: string): Promise<boolean> {
  const rows = await tx
    .delete(approvalRules)
    .where(and(eq(approvalRules.id, ruleId), eq(approvalRules.mandatory, false)))
    .returning({ id: approvalRules.id });
  return rows.length > 0;
}

export async function countApprovalRules(tx: CompanyTx, workerId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(approvalRules)
    .where(eq(approvalRules.workerId, workerId));
  return row?.count ?? 0;
}

// ── Facts read at decision time (design D4) ─────────────────────────────────

/** Lower-cased emails of the company's active members ("ngoài công ty", 0.2 #184). */
export async function conditionContext(tx: CompanyTx): Promise<ConditionContext> {
  const rows = await tx
    .select({ email: memberProfiles.email })
    .from(memberProfiles)
    .where(eq(memberProfiles.status, 'active'));
  return { activeMemberEmails: new Set(rows.map((row) => row.email.trim().toLowerCase())) };
}

export interface WorkerApprovalFacts extends GroupFacts {
  readonly workerId: string;
  readonly workerName: string;
  readonly workerStatus: (typeof workers.$inferSelect)['status'];
  readonly departmentId: string;
}

/** The worker's manager, its department head and the active members, as they are now. */
export async function workerApprovalFacts(
  tx: CompanyTx,
  workerId: string,
): Promise<WorkerApprovalFacts | null> {
  const [worker] = await tx
    .select({
      name: workers.name,
      status: workers.status,
      departmentId: workers.departmentId,
      managerMemberId: workers.managerMemberId,
    })
    .from(workers)
    .where(eq(workers.id, workerId));
  if (!worker) return null;
  const active = await tx
    .select({ id: members.id, role: members.role, departmentId: members.departmentId })
    .from(members)
    .where(eq(members.status, 'active'));
  const head = active.find(
    (member) => member.role === 'manager' && member.departmentId === worker.departmentId,
  );
  return {
    workerId,
    workerName: worker.name,
    workerStatus: worker.status,
    departmentId: worker.departmentId,
    managerMemberId: worker.managerMemberId,
    departmentHeadId: head?.id ?? null,
    activeMemberIds: new Set(active.map((member) => member.id)),
  };
}

/** The member as now (role, status), or null when not in this company. */
export async function approvalActor(
  tx: CompanyTx,
  memberId: string,
): Promise<ApprovalActor | null> {
  const [row] = await tx
    .select({ role: members.role, status: members.status })
    .from(members)
    .where(eq(members.id, memberId));
  return row ? { memberId, role: row.role, status: row.status } : null;
}

/** Active members of a group as it resolves now (who to tell, design D8). */
export async function groupMemberIds(
  tx: CompanyTx,
  approver: Approver,
  facts: GroupFacts,
): Promise<string[]> {
  const active = (id: string | null): id is string => id !== null && facts.activeMemberIds.has(id);
  if (approver.kind === 'manager' && active(facts.managerMemberId)) {
    return [facts.managerMemberId];
  }
  if (approver.kind === 'department_head' && active(facts.departmentHeadId)) {
    return [facts.departmentHeadId];
  }
  if (approver.kind === 'member' && active(approver.memberId)) return [approver.memberId];
  // owner_admin, or an empty group falling back to it (0.2 #175).
  const rows = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.status, 'active'), inArray(members.role, ['owner', 'admin'])));
  return rows.map((row) => row.id);
}

export async function memberNames(
  tx: CompanyTx,
  ids: readonly string[],
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await tx
    .select({ id: memberProfiles.id, name: memberProfiles.name })
    .from(memberProfiles)
    .where(inArray(memberProfiles.id, [...ids]));
  return Object.fromEntries(rows.map((row) => [row.id, row.name]));
}

// ── Where to reach approvers (design D8) ───────────────────────────────────

/** The worker's active bot of `kind`, if any. */
export async function activeBotChannel(
  tx: CompanyTx,
  workerId: string,
  kind: ChatAppKind,
): Promise<{ readonly id: string; readonly botExternalId: string } | null> {
  const [row] = await tx
    .select({ id: workerChannels.id, botExternalId: workerChannels.botExternalId })
    .from(workerChannels)
    .where(
      and(
        eq(workerChannels.workerId, workerId),
        eq(workerChannels.kind, kind),
        eq(workerChannels.status, 'active'),
      ),
    );
  return row ?? null;
}

/** The worker's active Telegram bot, if any. */
export async function activeTelegramChannel(
  tx: CompanyTx,
  workerId: string,
): Promise<{ readonly id: string } | null> {
  const row = await activeBotChannel(tx, workerId, 'telegram');
  return row ? { id: row.id } : null;
}

/** Member id → chat user id, for members who linked `kind` (Zalo: with this bot). */
export async function chatUserIds(
  tx: CompanyTx,
  kind: ChatAppKind,
  memberIds: readonly string[],
  botExternalId?: string,
): Promise<Map<string, string>> {
  if (memberIds.length === 0) return new Map();
  const rows = await tx
    .select({ memberId: channelIdentities.memberId, userId: channelIdentities.externalUserId })
    .from(channelIdentities)
    .where(
      and(identityScope(kind, botExternalId), inArray(channelIdentities.memberId, [...memberIds])),
    );
  return new Map(rows.map((row) => [row.memberId, row.userId]));
}

/** Member id → Telegram user id, for members who linked Telegram in this company. */
export async function telegramUserIds(
  tx: CompanyTx,
  memberIds: readonly string[],
): Promise<Map<string, string>> {
  return chatUserIds(tx, 'telegram', memberIds);
}

/** The member linked to a chat user of `kind` in this company (Zalo: with this bot). */
export async function memberByChatUser(
  tx: CompanyTx,
  kind: ChatAppKind,
  externalUserId: string,
  botExternalId?: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ memberId: channelIdentities.memberId })
    .from(channelIdentities)
    .where(
      and(identityScope(kind, botExternalId), eq(channelIdentities.externalUserId, externalUserId)),
    );
  return row?.memberId ?? null;
}

/** The member linked to a Telegram user in this company (button clicks, design D11). */
export async function memberByTelegramUser(
  tx: CompanyTx,
  telegramUserId: string,
): Promise<string | null> {
  return memberByChatUser(tx, 'telegram', telegramUserId);
}

export async function memberEmails(
  tx: CompanyTx,
  ids: readonly string[],
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await tx
    .select({ id: memberProfiles.id, email: memberProfiles.email })
    .from(memberProfiles)
    .where(and(inArray(memberProfiles.id, [...ids]), eq(memberProfiles.status, 'active')));
  return Object.fromEntries(rows.map((row) => [row.id, row.email]));
}

// ── Creating an Approval (design D5) ────────────────────────────────────────

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 4 characters without 0 O 1 I (spec "Mã việc ngắn"). */
export function approvalCode(): string {
  let code = '';
  for (let index = 0; index < 4; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/** JSON with sorted keys, no undefined: the same parameters always give the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** sha256(action key + canonical parameters), hex (0.2 #194). */
export function approvalDedupeKey(actionKey: string, params: unknown): string {
  return createHash('sha256')
    .update(`${actionKey}\n${canonicalJson(params)}`)
    .digest('hex');
}

export async function openDuplicate(
  tx: CompanyTx,
  key: {
    readonly workerId: string;
    readonly assignerMemberId: string | null;
    readonly dedupeKey: string;
  },
): Promise<{ readonly id: string; readonly code: string } | null> {
  const [row] = await tx
    .select({ id: approvals.id, code: approvals.code })
    .from(approvals)
    .where(
      and(
        eq(approvals.workerId, key.workerId),
        key.assignerMemberId === null
          ? isNull(approvals.assignerMemberId)
          : eq(approvals.assignerMemberId, key.assignerMemberId),
        eq(approvals.dedupeKey, key.dedupeKey),
        inArray(approvals.status, [...OPEN_APPROVAL_STATUSES]),
      ),
    )
    .limit(1);
  return row ?? null;
}

export interface NewApproval {
  readonly taskId: string;
  readonly workerId: string;
  readonly assignerMemberId: string | null;
  readonly actionKey: string;
  readonly payload: Record<string, unknown>;
  readonly groups: readonly RequiredGroup[];
}

export type CreateOutcome =
  | { readonly kind: 'created'; readonly approval: ApprovalRow }
  | { readonly kind: 'duplicate'; readonly code: string }
  /** The Task is not running any more (the reaper ended it): nothing was written. */
  | { readonly kind: 'task_not_running' };

/**
 * Inserts the Approval and one requirement row per group, and moves the Task
 * `running → waiting_approval`, in the caller's transaction (design D5). A concurrent
 * identical call loses on the partial unique index and gets `duplicate` (0.2 #194).
 */
export async function createApproval(tx: CompanyTx, input: NewApproval): Promise<CreateOutcome> {
  const dedupeKey = approvalDedupeKey(input.actionKey, input.payload);
  const duplicate = await openDuplicate(tx, { ...input, dedupeKey });
  if (duplicate) return { kind: 'duplicate', code: duplicate.code };

  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      // A savepoint: a unique violation must not abort the caller's transaction, and the
      // Task moves only together with the Approval row.
      const created = await tx.transaction(async (savepoint) => {
        const moved = await savepoint.execute(
          sql`update tasks set status = 'waiting_approval'
               where id = ${input.taskId} and status = 'running'`,
        );
        if ((moved.rowCount ?? 0) === 0) return null;
        const [row] = await savepoint
          .insert(approvals)
          .values({
            companyId: sql`app.current_company_id()`,
            taskId: input.taskId,
            workerId: input.workerId,
            assignerMemberId: input.assignerMemberId,
            actionKey: input.actionKey,
            code: approvalCode(),
            dedupeKey,
            proposedPayload: input.payload,
            remindAt: sql`now() + interval '24 hours'`,
            expiresAt: sql`now() + interval '72 hours'`,
          })
          .returning();
        if (!row) throw new Error('approval not inserted');
        await insertRequirements(savepoint, row.id, input.groups);
        return row;
      });
      return created ? { kind: 'created', approval: created } : { kind: 'task_not_running' };
    } catch (error) {
      if (isUniqueViolation(error, 'approvals_open_dedupe_uq')) {
        const raced = await openDuplicate(tx, { ...input, dedupeKey });
        return { kind: 'duplicate', code: raced?.code ?? '' };
      }
      if (!isUniqueViolation(error, 'approvals_pending_code_uq')) throw error;
    }
  }
  throw new Error('no free approval code');
}

export async function insertRequirements(
  tx: CompanyTx,
  approvalId: string,
  groups: readonly RequiredGroup[],
): Promise<void> {
  if (groups.length === 0) return;
  await tx.insert(approvalRequirements).values(
    groups.map((group) => ({
      companyId: sql`app.current_company_id()`,
      approvalId,
      ...approverColumns(group.approver),
      reasons: group.reasons,
    })),
  );
}

// ── Reading ─────────────────────────────────────────────────────────────────

export async function approvalById(tx: CompanyTx, id: string): Promise<ApprovalRow | null> {
  const [row] = await tx.select().from(approvals).where(eq(approvals.id, id));
  return row ?? null;
}

/** The Approval row locked for update (design D6): one decision at a time. */
export async function lockApproval(tx: CompanyTx, id: string): Promise<ApprovalRow | null> {
  const [row] = await tx.select().from(approvals).where(eq(approvals.id, id)).for('update');
  return row ?? null;
}

export async function requirementsOf(
  tx: CompanyTx,
  approvalIds: readonly string[],
): Promise<RequirementRow[]> {
  if (approvalIds.length === 0) return [];
  return tx
    .select()
    .from(approvalRequirements)
    .where(inArray(approvalRequirements.approvalId, [...approvalIds]))
    .orderBy(asc(approvalRequirements.id));
}

export function requirementApprover(row: RequirementRow): Approver {
  return toApprover(row.approverKind, row.approverMemberId);
}

/**
 * Pending approvals one member assigned in one conversation, newest first (context of their
 * next Task, 0.2 #194). Never another member's: in a group that would leak their content.
 */
export async function pendingApprovalsOfConversation(
  tx: CompanyTx,
  conversationId: string,
  assignerMemberId: string,
  limit = 5,
): Promise<ApprovalRow[]> {
  return tx
    .select({ approval: approvals })
    .from(approvals)
    .innerJoin(tasks, eq(tasks.id, approvals.taskId))
    .where(
      and(
        eq(tasks.conversationId, conversationId),
        eq(approvals.assignerMemberId, assignerMemberId),
        eq(approvals.status, 'pending'),
      ),
    )
    .orderBy(desc(approvals.createdAt))
    .limit(limit)
    .then((rows) => rows.map((row) => row.approval));
}

/** Every pending approval of the company with its requirements (inbox "Chờ tôi duyệt"). */
export async function pendingApprovals(tx: CompanyTx, limit = 500): Promise<ApprovalRow[]> {
  return tx
    .select()
    .from(approvals)
    .where(eq(approvals.status, 'pending'))
    .orderBy(asc(approvals.expiresAt), asc(approvals.id))
    .limit(limit);
}

export interface PageCursor {
  readonly at: Date;
  readonly id: string;
}

/** Open approvals the member assigned (inbox "Việc tôi giao đang chờ"). */
export async function openApprovalsAssignedBy(
  tx: CompanyTx,
  memberId: string,
  limit: number,
): Promise<ApprovalRow[]> {
  return tx
    .select()
    .from(approvals)
    .where(
      and(
        eq(approvals.assignerMemberId, memberId),
        inArray(approvals.status, [...OPEN_APPROVAL_STATUSES]),
      ),
    )
    .orderBy(asc(approvals.expiresAt), asc(approvals.id))
    .limit(limit);
}

/** Finished approvals the member assigned or decided (inbox "Đã xử lý"), newest first. */
export async function finishedApprovalsOf(
  tx: CompanyTx,
  memberId: string,
  options: { readonly cursor: PageCursor | null; readonly limit: number },
): Promise<ApprovalRow[]> {
  const at = sql`coalesce(${approvals.decidedAt}, ${approvals.createdAt})`;
  return tx
    .select()
    .from(approvals)
    .where(
      and(
        inArray(approvals.status, [...FINAL_APPROVAL_STATUSES]),
        sql`(${approvals.assignerMemberId} = ${memberId} OR EXISTS (
          SELECT 1 FROM approval_requirements r
           WHERE r.approval_id = ${approvals.id} AND r.decided_by_member_id = ${memberId}))`,
        options.cursor
          ? sql`(${at}, ${approvals.id}) < (${options.cursor.at.toISOString()}::timestamptz, ${options.cursor.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(at), desc(approvals.id))
    .limit(options.limit);
}

// ── Notifications (design D8) ───────────────────────────────────────────────

export interface NewNotice {
  readonly approvalId: string;
  readonly memberId: string | null;
  readonly via: ApprovalNoticeRow['via'];
  readonly kind: ApprovalNoticeRow['kind'];
  readonly workerChannelId?: string | null;
  readonly externalChatId?: string | null;
}

/** Records a notice before it is sent; null when this person already had this notice. */
export async function claimNotice(tx: CompanyTx, notice: NewNotice): Promise<string | null> {
  const [row] = await tx
    .insert(approvalNotifications)
    .values({
      companyId: sql`app.current_company_id()`,
      approvalId: notice.approvalId,
      memberId: notice.memberId,
      via: notice.via,
      kind: notice.kind,
      workerChannelId: notice.workerChannelId ?? null,
      externalChatId: notice.externalChatId ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: approvalNotifications.id });
  return row?.id ?? null;
}

/** A send failed: forget the claim, so the retried job tells this person (design D8). */
export async function releaseNotice(tx: CompanyTx, id: string): Promise<void> {
  await tx.delete(approvalNotifications).where(eq(approvalNotifications.id, id));
}

export async function updateNotice(
  tx: CompanyTx,
  id: string,
  set: { readonly via?: ApprovalNoticeRow['via']; readonly externalMessageId?: string | null },
): Promise<void> {
  await tx.update(approvalNotifications).set(set).where(eq(approvalNotifications.id, id));
}

export async function noticesOf(tx: CompanyTx, approvalId: string): Promise<ApprovalNoticeRow[]> {
  return tx
    .select()
    .from(approvalNotifications)
    .where(eq(approvalNotifications.approvalId, approvalId))
    .orderBy(asc(approvalNotifications.createdAt));
}

// ── Status changes outside a decision (design D7, D9, D10) ──────────────────

/** `waiting_approval → succeeded | failed | cancelled` once; false when it already ended. */
export async function finishWaitingTask(
  tx: CompanyTx,
  taskId: string,
  status: 'succeeded' | 'failed' | 'cancelled',
  stopReason: string | null,
): Promise<boolean> {
  const result = await tx.execute(
    sql`update tasks set status = ${status}, stop_reason = ${stopReason}, finished_at = now()
         where id = ${taskId} and status = 'waiting_approval'`,
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Moves an Approval from one of `from` to `to` (conditional). `stamp` is set to the database's
 * `now()`. Returns the row when it moved.
 */
export async function moveApproval(
  tx: CompanyTx,
  id: string,
  from: readonly ApprovalStatus[],
  to: ApprovalStatus,
  options: {
    readonly stamp?: 'decidedAt' | 'executingAt' | 'executedAt';
    readonly resultText?: string | null;
  } = {},
): Promise<ApprovalRow | null> {
  const [row] = await tx
    .update(approvals)
    .set({
      status: to,
      ...(options.stamp ? { [options.stamp]: sql`now()` } : {}),
      ...(options.resultText !== undefined ? { resultText: options.resultText } : {}),
    })
    .where(and(eq(approvals.id, id), inArray(approvals.status, [...from])))
    .returning();
  return row ?? null;
}

// ── Zalo short codes (change add-channel-zalo-dm D7) ──────────────────────

/**
 * The Approval of this worker with this code: the pending one if there is one, else the
 * latest (so a code decided elsewhere answers "đã được xử lý"). Codes are only unique among
 * pending Approvals; the bot's own worker bounds the search (D7).
 */
export async function approvalByCode(
  tx: CompanyTx,
  workerId: string,
  code: string,
): Promise<ApprovalRow | null> {
  const [row] = await tx
    .select()
    .from(approvals)
    .where(and(eq(approvals.workerId, workerId), eq(approvals.code, code)))
    .orderBy(sql`${approvals.status} = 'pending' desc`, desc(approvals.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Wrong confirm codes of a member on a bot in the last hour (counted in the DB, D7). Holds a
 * per-(bot, member) lock until the transaction ends, so parallel tries cannot all read
 * "under 10" before any of them is counted (like the link-code limit).
 */
export async function zaloConfirmFailuresLastHour(
  tx: CompanyTx,
  workerChannelId: string,
  memberId: string,
): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${workerChannelId}:${memberId}`}, 21))`,
  );
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(zaloConfirmFailures)
    .where(
      and(
        eq(zaloConfirmFailures.workerChannelId, workerChannelId),
        eq(zaloConfirmFailures.memberId, memberId),
        sql`${zaloConfirmFailures.attemptedAt} > now() - interval '60 minutes'`,
      ),
    );
  return row?.count ?? 0;
}

export async function recordZaloConfirmFailure(
  tx: CompanyTx,
  workerChannelId: string,
  memberId: string,
): Promise<void> {
  await tx.insert(zaloConfirmFailures).values({
    companyId: sql`app.current_company_id()`,
    workerChannelId,
    memberId,
  });
}

/** May `memberId` still decide one undecided group of a pending Approval? (D4, card buttons) */
export async function memberCanDecide(
  tx: CompanyTx,
  approval: ApprovalRow,
  memberId: string,
): Promise<boolean> {
  if (approval.status !== 'pending') return false;
  const actor = await approvalActor(tx, memberId);
  const facts = await workerApprovalFacts(tx, approval.workerId);
  if (!actor || !facts) return false;
  return (await requirementsOf(tx, [approval.id])).some(
    (row) => row.decision === null && isEligible(actor, requirementApprover(row), facts),
  );
}

/** Sets `reminded_at` once (design D9): true only for the sweep that set it. */
export async function markReminded(tx: CompanyTx, id: string): Promise<boolean> {
  const rows = await tx
    .update(approvals)
    .set({ remindedAt: sql`now()` })
    .where(
      and(
        eq(approvals.id, id),
        eq(approvals.status, 'pending'),
        isNull(approvals.remindedAt),
        sql`${approvals.remindAt} <= now()`,
      ),
    )
    .returning({ id: approvals.id });
  return rows.length > 0;
}

/** Claims telling the assigner the outcome (once, design D7 / D9): true for the first caller. */
export async function claimOutcomeNotice(tx: CompanyTx, id: string): Promise<boolean> {
  const rows = await tx
    .update(approvals)
    .set({ outcomeNotifiedAt: sql`now()` })
    .where(
      and(
        eq(approvals.id, id),
        isNull(approvals.outcomeNotifiedAt),
        inArray(approvals.status, [...FINAL_APPROVAL_STATUSES]),
      ),
    )
    .returning({ id: approvals.id });
  return rows.length > 0;
}

/** The outcome message could not be sent: let the retried `sync` send it. */
export async function releaseOutcomeNotice(tx: CompanyTx, id: string): Promise<void> {
  await tx.update(approvals).set({ outcomeNotifiedAt: null }).where(eq(approvals.id, id));
}

/** Web chat cards of an Approval (message ids, conversation). */
export async function approvalCards(
  tx: CompanyTx,
  approvalId: string,
): Promise<Array<{ readonly id: string; readonly conversationId: string }>> {
  return tx
    .select({ id: taskMessages.id, conversationId: taskMessages.conversationId })
    .from(taskMessages)
    .where(eq(taskMessages.approvalId, approvalId));
}

/** `pending → expired` when 72 hours have passed (by the database clock). */
export async function expireApproval(tx: CompanyTx, id: string): Promise<ApprovalRow | null> {
  const [row] = await tx
    .update(approvals)
    .set({ status: 'expired', decidedAt: sql`now()` })
    .where(
      and(
        eq(approvals.id, id),
        eq(approvals.status, 'pending'),
        sql`${approvals.expiresAt} <= now()`,
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * The worker stops working (design D10): its `pending | approved` approvals are cancelled
 * and their Tasks cancelled with `stopReason`, in the caller's transaction. `executing`
 * ones finish on their own.
 */
export async function cancelWorkerApprovals(
  tx: CompanyTx,
  workerId: string,
  stopReason: 'worker_suspended' | 'worker_offboarded',
): Promise<ApprovalRow[]> {
  const cancelled = await tx
    .update(approvals)
    .set({ status: 'cancelled', decidedAt: sql`now()` })
    .where(
      and(eq(approvals.workerId, workerId), inArray(approvals.status, ['pending', 'approved'])),
    )
    .returning();
  for (const approval of cancelled) {
    await finishWaitingTask(tx, approval.taskId, 'cancelled', stopReason);
  }
  return cancelled;
}

// ── Across companies (SECURITY DEFINER, apps/runner only) ───────────────────

export type DueKind = 'remind' | 'expire' | 'stuck';
export interface ApprovalDue {
  readonly companyId: string;
  readonly approvalId: string;
  readonly kind: DueKind;
}

export async function approvalsDue(
  database: Pick<Database, 'pool'>,
  stuckAfterSeconds: number,
): Promise<ApprovalDue[]> {
  const { rows } = await database.pool.query<{
    company_id: string;
    approval_id: string;
    kind: DueKind;
  }>('select * from app.approvals_due($1)', [stuckAfterSeconds]);
  return rows.map((row) => ({
    companyId: row.company_id,
    approvalId: row.approval_id,
    kind: row.kind,
  }));
}

/** Empties the content of finished approvals older than 90 days (0.2 #019). */
export async function approvalContentCleanup(database: Pick<Database, 'pool'>): Promise<number> {
  const { rows } = await database.pool.query<{ approval_content_cleanup: string }>(
    'select app.approval_content_cleanup()',
  );
  return Number(rows[0]?.approval_content_cleanup ?? 0);
}

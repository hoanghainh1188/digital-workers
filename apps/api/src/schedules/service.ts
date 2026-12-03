import { readIntake } from '@dw/channels';
import {
  actorMay,
  dueText,
  SCHEDULE_DESTINATIONS,
  SCHEDULE_LIMITS,
  type ScheduleDestination,
  type ScheduleRule,
  scheduleInstructionSchema,
  scheduleLabel,
  scheduleRuleSchema,
  scheduleSentence,
} from '@dw/core';
import {
  activeTelegramChannel,
  type CompanyTx,
  createSchedule,
  databaseNow,
  deleteSchedule,
  groupTitles,
  hasTelegramLink,
  lastScheduleRuns,
  listSchedules,
  memberNames,
  recentScheduleRuns,
  recordAudit,
  registeredGroupsOf,
  ruleOf,
  type ScheduleContent,
  type ScheduleRow,
  type ScheduleRunView,
  scheduleById,
  setScheduleEnabled,
  updateScheduleContent,
} from '@dw/db';
import { z } from 'zod';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { workerActor } from '../workers/people.ts';
import { viewableWorker } from '../workers/views.ts';

/**
 * Worker schedules (change add-schedules D4, D8, D10; spec worker-schedules). Viewing
 * follows `worker.view`; changing needs `schedule.manage` (0.2 #196). AuditEvents carry
 * field names only, never the instruction.
 */

export const SCHEDULE_ERRORS = {
  limit: 'SCHEDULE_LIMIT',
  invalid: 'SCHEDULE_INVALID',
  destination: 'DESTINATION_INVALID',
  offboarded: 'WORKER_OFFBOARDED',
  ownerInvalid: 'SCHEDULE_OWNER_INVALID',
} as const;

export const scheduleContentSchema = z.strictObject({
  repeat: z.enum(['daily', 'weekly', 'monthly']),
  weekdays: z.number().int().nullable(),
  monthDay: z.number().int().nullable(),
  minuteOfDay: z.number().int(),
  instruction: z.string().max(SCHEDULE_LIMITS.instructionMax * 2),
  destination: z.enum(SCHEDULE_DESTINATIONS),
  chatGroupId: z.uuid().nullable().default(null),
});
export type ScheduleContentInput = z.infer<typeof scheduleContentSchema>;

/** PATCH: either the whole form, or `{ enabled }` alone (toggling keeps the owner, D4). */
export const schedulePatchSchema = z.union([
  z.strictObject({ enabled: z.boolean() }),
  scheduleContentSchema,
]);
export type SchedulePatch = z.infer<typeof schedulePatchSchema>;

export interface DestinationOption {
  readonly kind: ScheduleDestination;
  readonly groupId: string | null;
  readonly title: string | null;
}

export interface ScheduleView {
  readonly id: string;
  readonly repeat: ScheduleRule['repeat'];
  readonly weekdays: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
  readonly sentence: string;
  readonly label: string;
  readonly instruction: string;
  readonly destination: ScheduleDestination;
  readonly chatGroup: { readonly id: string; readonly title: string } | null;
  readonly owner: { readonly id: string; readonly name: string };
  readonly enabled: boolean;
  readonly disabledReason: string | null;
  readonly nextRunAt: Date | null;
  readonly nextRunText: string | null;
  readonly lastRun: RunView | null;
}

export interface RunView {
  readonly id: string;
  readonly scheduleId: string;
  readonly dueAt: Date;
  readonly label: string;
  readonly scheduleDeleted: boolean;
  /** Xong / Chờ duyệt / Lỗi / Bỏ qua … derived from the run and its Task. */
  readonly result:
    | 'queued'
    | 'running'
    | 'succeeded'
    | 'waiting_approval'
    | 'failed'
    | 'stopped'
    | 'cancelled'
    | 'skipped';
  readonly reason: string | null;
  readonly taskId: string | null;
}

type Member = { readonly memberId: string };
type WorkerRow = { readonly id: string; readonly status: string; readonly departmentId: string };

async function scheduleContext(tx: CompanyTx, member: Member, workerId: string, write: boolean) {
  const actor = await workerActor(tx, member);
  if (!actor) return denied('FORBIDDEN');
  const viewable = await viewableWorker(tx, actor, workerId);
  if (!viewable.ok) return viewable;
  if (write && !actorMay(actor, 'schedule.manage', viewable.value.departmentId)) {
    return denied('FORBIDDEN');
  }
  return ok({ actor, worker: viewable.value });
}

/** Web chat always; a bot DM / group only for a working worker (FR-02-03, #146). */
const chatAppsAllowed = (status: string) => status === 'active' || status === 'suspended';

/** Where `memberId` may send a schedule's result (design D10). */
export async function destinationsFor(
  tx: CompanyTx,
  worker: WorkerRow,
  memberId: string,
): Promise<DestinationOption[]> {
  const options: DestinationOption[] = [{ kind: 'web', groupId: null, title: null }];
  if (!chatAppsAllowed(worker.status)) return options;
  const channel = await activeTelegramChannel(tx, worker.id);
  if (channel && (await hasTelegramLink(tx, memberId))) {
    options.push({ kind: 'telegram_dm', groupId: null, title: null });
  }
  for (const group of await registeredGroupsOf(tx, worker.id)) {
    options.push({ kind: 'group', groupId: group.id, title: group.title });
  }
  return options;
}

function parseContent(input: ScheduleContentInput): ScheduleContent | Outcome<never> {
  const rule = scheduleRuleSchema.safeParse(input);
  const instruction = scheduleInstructionSchema.safeParse(input.instruction);
  if (!rule.success || !instruction.success) return rejected(400, SCHEDULE_ERRORS.invalid);
  if ((input.destination === 'group') !== (input.chatGroupId !== null)) {
    return rejected(400, SCHEDULE_ERRORS.destination);
  }
  return {
    ...rule.data,
    instruction: instruction.data,
    destination: input.destination,
    chatGroupId: input.chatGroupId,
  };
}

const isOutcome = (value: unknown): value is Outcome<never> =>
  typeof value === 'object' && value !== null && 'ok' in value;

/** The owner may still give this worker work (spec "Người đặt lịch", 0.2 #204). */
async function ownerMayAssign(tx: CompanyTx, workerId: string, memberId: string) {
  const intake = await readIntake(tx, { workerId, memberId });
  return intake !== null && (intake.access === 'ok' || intake.access === 'draft');
}

async function checkDestination(
  tx: CompanyTx,
  worker: WorkerRow,
  memberId: string,
  content: ScheduleContent,
): Promise<Outcome<never> | null> {
  const options = await destinationsFor(tx, worker, memberId);
  const allowed = options.some(
    (option) =>
      option.kind === content.destination &&
      (content.destination !== 'group' || option.groupId === content.chatGroupId),
  );
  return allowed ? null : rejected(400, SCHEDULE_ERRORS.destination);
}

function audit(tx: CompanyTx, member: Member, action: string, id: string, fields: string[]) {
  return recordAudit(tx, {
    actorMemberId: member.memberId,
    action,
    targetType: 'worker_schedule',
    targetId: id,
    fields,
  });
}

function changedFields(before: ScheduleRow, after: ScheduleContent): string[] {
  const fields: string[] = [];
  if (
    before.repeat !== after.repeat ||
    before.weekdays !== after.weekdays ||
    before.monthDay !== after.monthDay
  ) {
    fields.push('repeat');
  }
  if (before.minuteOfDay !== after.minuteOfDay) fields.push('minute_of_day');
  if (before.instruction !== after.instruction) fields.push('instruction');
  if (before.destination !== after.destination || before.chatGroupId !== after.chatGroupId) {
    fields.push('destination');
  }
  return fields;
}

export function runResult(run: ScheduleRunView): RunView['result'] {
  if (run.outcome === 'skipped') return 'skipped';
  if (run.outcome === 'failed') return 'failed';
  const status = run.taskStatus ?? 'queued';
  return status === 'collecting' ? 'queued' : status;
}

function runView(run: ScheduleRunView): RunView {
  return {
    id: run.id,
    scheduleId: run.scheduleId,
    dueAt: run.dueAt,
    label: scheduleLabel(run.schedule),
    scheduleDeleted: run.schedule.deleted,
    result: runResult(run),
    reason: run.reason,
    taskId: run.taskId,
  };
}

async function views(tx: CompanyTx, rows: readonly ScheduleRow[]) {
  const names = await memberNames(
    tx,
    rows.map((row) => row.ownerMemberId),
  );
  const titles = await groupTitles(
    tx,
    rows.map((row) => row.chatGroupId).filter((id): id is string => id !== null),
  );
  const runs = await lastScheduleRuns(
    tx,
    rows.map((row) => row.id),
  );
  return rows.map((row): ScheduleView => {
    const last = runs.find((run) => run.scheduleId === row.id);
    return {
      id: row.id,
      repeat: row.repeat,
      weekdays: row.weekdays,
      monthDay: row.monthDay,
      minuteOfDay: row.minuteOfDay,
      sentence: scheduleSentence(ruleOf(row)),
      label: scheduleLabel(ruleOf(row)),
      instruction: row.instruction ?? '',
      destination: row.destination,
      chatGroup: row.chatGroupId
        ? { id: row.chatGroupId, title: titles[row.chatGroupId] ?? '' }
        : null,
      owner: { id: row.ownerMemberId, name: names[row.ownerMemberId] ?? '' },
      enabled: row.enabled,
      disabledReason: row.disabledReason,
      nextRunAt: row.enabled ? row.nextRunAt : null,
      nextRunText: row.enabled ? dueText(row.nextRunAt) : null,
      lastRun: last ? runView(last) : null,
    };
  });
}

export async function listWorkerSchedules(
  tx: CompanyTx,
  member: Member,
  workerId: string,
): Promise<
  Outcome<{
    schedules: ScheduleView[];
    destinations: DestinationOption[];
    canManage: boolean;
    limit: number;
    workerStatus: string;
  }>
> {
  const context = await scheduleContext(tx, member, workerId, false);
  if (!context.ok) return context;
  const { actor, worker } = context.value;
  return ok({
    schedules: await views(tx, await listSchedules(tx, workerId)),
    destinations: await destinationsFor(tx, worker, member.memberId),
    canManage: actorMay(actor, 'schedule.manage', worker.departmentId),
    limit: SCHEDULE_LIMITS.perWorker,
    workerStatus: worker.status,
  });
}

export async function listWorkerRuns(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  limit: number,
): Promise<Outcome<{ runs: RunView[] }>> {
  const context = await scheduleContext(tx, member, workerId, false);
  if (!context.ok) return context;
  const runs = await recentScheduleRuns(tx, workerId, limit);
  return ok({ runs: runs.map(runView) });
}

async function prepareContent(
  tx: CompanyTx,
  member: Member,
  worker: WorkerRow,
  input: ScheduleContentInput,
): Promise<ScheduleContent | Outcome<never>> {
  if (worker.status === 'offboarded') return rejected(409, SCHEDULE_ERRORS.offboarded);
  const content = parseContent(input);
  if (isOutcome(content)) return content;
  const destination = await checkDestination(tx, worker, member.memberId, content);
  if (destination) return destination;
  // The saver becomes the owner (D4): they must be able to give this worker work.
  if (!(await ownerMayAssign(tx, worker.id, member.memberId))) {
    return rejected(409, SCHEDULE_ERRORS.ownerInvalid);
  }
  return content;
}

export async function addSchedule(
  tx: CompanyTx,
  member: Member & { readonly companyId: string },
  workerId: string,
  input: ScheduleContentInput,
): Promise<Outcome<ScheduleView>> {
  const context = await scheduleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  const content = await prepareContent(tx, member, context.value.worker, input);
  if (isOutcome(content)) return content;
  const row = await createSchedule(tx, {
    companyId: member.companyId,
    workerId,
    ownerMemberId: member.memberId,
    content,
    now: await databaseNow(tx),
  });
  if (!row) return rejected(409, SCHEDULE_ERRORS.limit);
  await audit(tx, member, 'schedule.created', row.id, [
    'repeat',
    'minute_of_day',
    'instruction',
    'destination',
  ]);
  const [view] = await views(tx, [row]);
  return view ? ok(view) : notFound;
}

export async function patchSchedule(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  scheduleId: string,
  patch: SchedulePatch,
): Promise<Outcome<ScheduleView>> {
  const context = await scheduleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  const { worker } = context.value;
  const stored = z.uuid().safeParse(scheduleId).success
    ? await scheduleById(tx, workerId, scheduleId)
    : null;
  if (!stored) return notFound;
  const now = await databaseNow(tx);
  if ('enabled' in patch) {
    if (patch.enabled === stored.enabled) {
      const [same] = await views(tx, [stored]);
      return same ? ok(same) : notFound;
    }
    if (patch.enabled) {
      if (worker.status === 'offboarded') return rejected(409, SCHEDULE_ERRORS.offboarded);
      // Toggling keeps the owner (D4); an owner without access must be replaced by editing.
      if (!(await ownerMayAssign(tx, workerId, stored.ownerMemberId))) {
        return rejected(409, SCHEDULE_ERRORS.ownerInvalid);
      }
    }
    const toggled = await setScheduleEnabled(tx, { schedule: stored, enabled: patch.enabled, now });
    if (!toggled) return notFound;
    await audit(tx, member, patch.enabled ? 'schedule.enabled' : 'schedule.disabled', stored.id, [
      'enabled',
    ]);
    const [view] = await views(tx, [toggled]);
    return view ? ok(view) : notFound;
  }
  const content = await prepareContent(tx, member, worker, patch);
  if (isOutcome(content)) return content;
  const fields = changedFields(stored, content);
  const updated = await updateScheduleContent(tx, {
    scheduleId: stored.id,
    ownerMemberId: member.memberId,
    content,
    now,
  });
  if (!updated) return notFound;
  if (stored.ownerMemberId !== member.memberId) fields.push('owner');
  await audit(tx, member, 'schedule.updated', stored.id, fields);
  const [view] = await views(tx, [updated]);
  return view ? ok(view) : notFound;
}

export async function removeSchedule(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  scheduleId: string,
): Promise<Outcome<{ id: string }>> {
  const context = await scheduleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  const stored = z.uuid().safeParse(scheduleId).success
    ? await scheduleById(tx, workerId, scheduleId)
    : null;
  if (!stored) return notFound;
  await deleteSchedule(tx, stored.id);
  await audit(tx, member, 'schedule.deleted', stored.id, ['deleted_at']);
  return ok({ id: stored.id });
}

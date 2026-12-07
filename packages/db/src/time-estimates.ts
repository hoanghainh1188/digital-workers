import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { workTimeEstimates } from './schema/payroll.ts';
import { skills, workerSkills } from './schema/skills.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * Time estimates of a worker (change add-payroll-and-morning-report D3, spec
 * work-time-estimates): one per assigned skill plus a default ("việc khác"), 1 – 480
 * minutes. Estimates of skills taken off the worker are kept (a re-assignment finds them),
 * but are not listed for editing.
 */

export const MIN_ESTIMATE_MINUTES = 1;
export const MAX_ESTIMATE_MINUTES = 480;

export interface SkillEstimate {
  readonly skillId: string;
  readonly name: string;
  readonly title: string;
  readonly minutes: number | null;
}

export interface WorkerEstimates {
  readonly defaultMinutes: number | null;
  /** Skills assigned to the worker now, by title. */
  readonly skills: readonly SkillEstimate[];
}

export interface EstimatesInput {
  readonly defaultMinutes: number | null;
  /** Assigned skills only; a skill left out (or null) has its estimate removed. */
  readonly skills: ReadonlyArray<{ readonly skillId: string; readonly minutes: number | null }>;
}

export type ReplaceEstimatesResult =
  | { readonly kind: 'ok'; readonly estimates: WorkerEstimates }
  | { readonly kind: 'skill_not_assigned'; readonly skillId: string };

export async function workerEstimates(tx: CompanyTx, workerId: string): Promise<WorkerEstimates> {
  const found = (await estimatesOfWorkers(tx, [workerId])).get(workerId);
  return { defaultMinutes: found?.defaultMinutes ?? null, skills: found?.skills ?? [] };
}

/** A worker's estimates plus those kept for skills no longer assigned (still used by D3). */
export interface WorkerEstimatesWithKept extends WorkerEstimates {
  /** Stored estimates of skills taken off the worker, by title. */
  readonly kept: readonly SkillEstimate[];
}

/** The estimates of several workers in two queries (the time-estimates list, review #99). */
export async function estimatesOfWorkers(
  tx: CompanyTx,
  workerIds: readonly string[],
): Promise<Map<string, WorkerEstimatesWithKept>> {
  const result = new Map<string, WorkerEstimatesWithKept>();
  if (workerIds.length === 0) return result;
  const assigned = await tx
    .select({
      workerId: workerSkills.workerId,
      skillId: skills.id,
      name: skills.name,
      title: skills.title,
      minutes: workTimeEstimates.minutes,
    })
    .from(workerSkills)
    .innerJoin(
      skills,
      and(eq(skills.companyId, workerSkills.companyId), eq(skills.id, workerSkills.skillId)),
    )
    .leftJoin(
      workTimeEstimates,
      and(
        eq(workTimeEstimates.companyId, workerSkills.companyId),
        eq(workTimeEstimates.workerId, workerSkills.workerId),
        eq(workTimeEstimates.skillId, workerSkills.skillId),
      ),
    )
    .where(inArray(workerSkills.workerId, [...workerIds]))
    .orderBy(asc(skills.title), asc(skills.id));
  const stored = await tx
    .select({
      workerId: workTimeEstimates.workerId,
      skillId: workTimeEstimates.skillId,
      minutes: workTimeEstimates.minutes,
      name: skills.name,
      title: skills.title,
    })
    .from(workTimeEstimates)
    .leftJoin(
      skills,
      and(
        eq(skills.companyId, workTimeEstimates.companyId),
        eq(skills.id, workTimeEstimates.skillId),
      ),
    )
    .where(inArray(workTimeEstimates.workerId, [...workerIds]))
    .orderBy(asc(skills.title), asc(skills.id));
  for (const workerId of workerIds) {
    const mine = assigned.filter((row) => row.workerId === workerId);
    const onWorker = new Set(mine.map((row) => row.skillId));
    const own = stored.filter((row) => row.workerId === workerId);
    result.set(workerId, {
      defaultMinutes: own.find((row) => row.skillId === null)?.minutes ?? null,
      skills: mine.map(({ workerId: _, ...skill }) => skill),
      kept: own.flatMap((row) =>
        row.skillId !== null && !onWorker.has(row.skillId)
          ? [
              {
                skillId: row.skillId,
                name: row.name ?? '',
                title: row.title ?? '',
                minutes: row.minutes,
              },
            ]
          : [],
      ),
    });
  }
  return result;
}

const show = (minutes: number | null | undefined) => (minutes == null ? '—' : String(minutes));

/**
 * Replaces the worker's default and assigned-skill estimates in one go, with one
 * `time_estimate.updated` AuditEvent naming each changed estimate and its old → new minutes
 * (the minutes are not secret; spec work-time-estimates "Lưu định mức").
 */
export async function replaceWorkerEstimates(
  tx: CompanyTx,
  workerId: string,
  input: EstimatesInput,
  actorMemberId: string,
): Promise<ReplaceEstimatesResult> {
  const before = await workerEstimates(tx, workerId);
  const assigned = new Map(before.skills.map((skill) => [skill.skillId, skill]));
  for (const item of input.skills) {
    if (!assigned.has(item.skillId)) return { kind: 'skill_not_assigned', skillId: item.skillId };
  }
  const wanted = new Map(input.skills.map((item) => [item.skillId, item.minutes]));
  const changes: string[] = [];

  const write = async (skillId: string | null, minutes: number | null) => {
    const match =
      skillId === null
        ? and(eq(workTimeEstimates.workerId, workerId), isNull(workTimeEstimates.skillId))
        : and(eq(workTimeEstimates.workerId, workerId), eq(workTimeEstimates.skillId, skillId));
    await tx.delete(workTimeEstimates).where(match);
    if (minutes === null) return;
    await tx.insert(workTimeEstimates).values({
      companyId: sql`app.current_company_id()`,
      workerId,
      skillId,
      minutes,
      updatedByMemberId: actorMemberId,
    });
  };

  if (before.defaultMinutes !== input.defaultMinutes) {
    await write(null, input.defaultMinutes);
    changes.push(`default:${show(before.defaultMinutes)}→${show(input.defaultMinutes)}`);
  }
  for (const skill of before.skills) {
    const next = wanted.get(skill.skillId) ?? null;
    if (skill.minutes === next) continue;
    await write(skill.skillId, next);
    changes.push(`skill:${skill.skillId}:${show(skill.minutes)}→${show(next)}`);
  }
  if (changes.length > 0) {
    await recordAudit(tx, {
      actorMemberId,
      action: 'time_estimate.updated',
      targetType: 'worker',
      targetId: workerId,
      fields: changes,
    });
  }
  return { kind: 'ok', estimates: await workerEstimates(tx, workerId) };
}

export interface SkillTaskCount {
  readonly workerId: string;
  /** NULL: Tasks without a skill (counted against the default estimate). */
  readonly skillId: string | null;
  readonly succeeded: number;
}

/** Succeeded Tasks per (worker, skill) that ended in [start, end): the estimate dialog's counts. */
export async function skillTaskCounts(
  tx: CompanyTx,
  range: { readonly start: Date; readonly end: Date },
  workerIds: readonly string[],
): Promise<SkillTaskCount[]> {
  if (workerIds.length === 0) return [];
  const result = await tx.execute(
    sql`select t.worker_id, t.skill_id, count(*) as succeeded
          from tasks t
         where t.company_id = app.current_company_id()
           and t.status = 'succeeded'
           and t.finished_at >= ${range.start.toISOString()}
           and t.finished_at < ${range.end.toISOString()}
           and t.worker_id in (${sql.join(
             workerIds.map((id) => sql`${id}::uuid`),
             sql`, `,
           )})
         group by t.worker_id, t.skill_id`,
  );
  return (
    result.rows as Array<{ worker_id: string; skill_id: string | null; succeeded: string }>
  ).map((row) => ({
    workerId: row.worker_id,
    skillId: row.skill_id,
    succeeded: Number(row.succeeded),
  }));
}

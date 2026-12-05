import {
  ALERT_KIND_TEXTS,
  alertSentence,
  evaluateAlerts,
  MONITOR_THRESHOLDS,
  REVIEW_KIND_TEXTS,
  SEVERITY_TEXTS,
} from '@dw/core/review';
import {
  activePeople,
  type CompanyTx,
  claimReviewNotices,
  type Database,
  memberProfiles,
  monitorCompanies,
  monitorMetrics,
  type NoticePerson,
  type ReviewRow,
  recordWorkerAlert,
  reviewById,
  reviewNoticeCompanies,
  skills,
  withCompany,
  workers,
} from '@dw/db';
import { and, eq } from '@dw/db/drizzle';
import {
  type Mailer,
  type RenderedEmail,
  reviewDecidedTemplate,
  reviewRequestedTemplate,
  workerAlertTemplate,
} from '@dw/mail';
import type { LoopLogger } from './runtime/loop.ts';

/**
 * Post-official monitor and review emails (change add-review-and-scanner D12, D13).
 *
 * `run` (hourly): for each company with an official worker, read the numbers under RLS,
 * record new alerts (one per worker, kind and Vietnam day) and email them after commit.
 * It never changes a worker's status (0.2 #237).
 *
 * `notices` (every minute): claims the review emails written in the same transaction as the
 * review's change and sends them after commit. A failed send is logged, never retried.
 */

export interface MonitorJobDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  readonly logger: LoopLogger;
}

interface Outgoing {
  readonly to: string;
  readonly mail: RenderedEmail;
  /** For the log only: ids, never an address. */
  readonly ref: Record<string, string>;
}

/** How many notices one company sends per run; the rest wait for the next minute. */
const NOTICE_BATCH = 50;

export function createMonitorJobs(deps: MonitorJobDeps) {
  const inCompany = <T>(companyId: string, fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);
  const workerUrl = (workerId: string) => `${deps.webOrigin}/workers/${workerId}`;

  async function sendAll(companyId: string, outgoing: readonly Outgoing[]): Promise<void> {
    for (const item of outgoing) {
      try {
        await deps.mailer.send({ to: item.to, ...item.mail });
      } catch (error) {
        deps.logger.warn(
          { companyId, ...item.ref, error: error instanceof Error ? error.name : 'unknown' },
          'monitor email failed; not retried',
        );
      }
    }
  }

  /** One company's new alerts and their emails, under its RLS. */
  async function alertsOf(tx: CompanyTx, now: Date): Promise<Outgoing[]> {
    const outgoing: Outgoing[] = [];
    for (const worker of await monitorMetrics(tx, now, MONITOR_THRESHOLDS.failureWindowMinutes)) {
      const fresh = [];
      for (const candidate of evaluateAlerts(worker.metrics)) {
        const row = await recordWorkerAlert(tx, {
          workerId: worker.id,
          day: worker.day,
          ...candidate,
        });
        if (row) fresh.push({ id: row.id, ...candidate });
      }
      if (fresh.length === 0) continue;
      const people = await activePeople(tx, ['owner', 'admin'], worker.managerMemberId);
      for (const alert of fresh) {
        for (const person of people) {
          outgoing.push({
            to: person.email,
            mail: workerAlertTemplate({
              name: person.name,
              workerName: worker.name,
              kindLabel: ALERT_KIND_TEXTS[alert.kind],
              sentence: alertSentence(alert.kind, alert.metrics),
              url: workerUrl(worker.id),
            }),
            ref: { alertId: alert.id, memberId: person.id },
          });
        }
      }
    }
    return outgoing;
  }

  async function run(now: Date): Promise<void> {
    for (const companyId of await monitorCompanies(deps.database)) {
      try {
        const outgoing = await inCompany(companyId, (tx) => alertsOf(tx, now));
        await sendAll(companyId, outgoing);
      } catch (error) {
        // One company's failure does not stop the others; the next hour tries again.
        deps.logger.error(
          { companyId, error: error instanceof Error ? error.message : 'unknown' },
          'monitor failed for a company',
        );
      }
    }
  }

  /** An active member, or null: no email to someone who has left. */
  async function personById(tx: CompanyTx, id: string | null): Promise<NoticePerson | null> {
    if (!id) return null;
    const [person] = await tx
      .select({ id: memberProfiles.id, name: memberProfiles.name, email: memberProfiles.email })
      .from(memberProfiles)
      .where(and(eq(memberProfiles.id, id), eq(memberProfiles.status, 'active')));
    return person ?? null;
  }

  /** The name and page of what a review is about: the worker, or the skill for a version. */
  async function targetOf(
    tx: CompanyTx,
    review: ReviewRow,
  ): Promise<{ name: string; url: string } | null> {
    const [worker] = review.workerId
      ? await tx.select({ name: workers.name }).from(workers).where(eq(workers.id, review.workerId))
      : [];
    const [skill] = review.skillId
      ? await tx.select({ title: skills.title }).from(skills).where(eq(skills.id, review.skillId))
      : [];
    if (review.kind === 'skill_version' && skill && review.skillId) {
      return { name: skill.title, url: `${deps.webOrigin}/skills/${review.skillId}` };
    }
    if (!worker || !review.workerId) return null;
    const name =
      review.kind === 'skill_assignment' && skill ? `${skill.title} → ${worker.name}` : worker.name;
    return { name, url: workerUrl(review.workerId) };
  }

  async function noticesOf(tx: CompanyTx): Promise<Outgoing[]> {
    const outgoing: Outgoing[] = [];
    for (const notice of await claimReviewNotices(tx, NOTICE_BATCH)) {
      const review = await reviewById(tx, notice.reviewId);
      const target = review ? await targetOf(tx, review) : null;
      if (!review || !target) continue;
      const common = {
        kindLabel: REVIEW_KIND_TEXTS[review.kind],
        targetName: target.name,
        riskLabel: SEVERITY_TEXTS[review.finalRisk ?? review.risk],
        url: target.url,
      };
      const requester = await personById(tx, review.requestedByMemberId);
      if (notice.kind === 'requested') {
        const requesterName = requester?.name;
        for (const person of await activePeople(tx, ['owner', 'admin'])) {
          outgoing.push({
            to: person.email,
            mail: reviewRequestedTemplate({
              ...common,
              name: person.name,
              requesterName: requesterName ?? '',
            }),
            ref: { reviewId: review.id, memberId: person.id },
          });
        }
        continue;
      }
      const [decider] = review.decidedByMemberId
        ? await tx
            .select({ name: memberProfiles.name })
            .from(memberProfiles)
            .where(eq(memberProfiles.id, review.decidedByMemberId))
        : [];
      if (!requester || !decider || review.status === 'pending') continue;
      outgoing.push({
        to: requester.email,
        mail: reviewDecidedTemplate({
          ...common,
          name: requester.name,
          approved: review.status === 'approved',
          deciderName: decider.name,
        }),
        ref: { reviewId: review.id, memberId: requester.id },
      });
    }
    return outgoing;
  }

  async function notices(): Promise<void> {
    for (const companyId of await reviewNoticeCompanies(deps.database)) {
      try {
        const outgoing = await inCompany(companyId, noticesOf);
        await sendAll(companyId, outgoing);
      } catch (error) {
        deps.logger.error(
          { companyId, error: error instanceof Error ? error.message : 'unknown' },
          'review notices failed for a company',
        );
      }
    }
  }

  return { run, notices };
}

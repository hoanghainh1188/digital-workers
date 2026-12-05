import { maxRisk, type RiskLevel } from '@dw/core';
import type { CompanyTx, ReviewRow } from '@dw/db';
import { applyGrantRaise } from '../connectors/grants.ts';
import { notFound, type Outcome, ok } from '../org/outcome.ts';
import { activateAssignment, dropAssignmentRequest } from '../skills/assignments.ts';
import { loadSkill, versionById } from '../skills/store.ts';
import { applyVersionApproval, applyVersionRejection } from '../skills/versions.ts';
import { activateFromReview, recordProposalReturned } from '../workers/lifecycle.ts';
import type { FreshActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';
import {
  type Scan,
  scanAssignmentReview,
  scanContext,
  scanGrantReview,
  scanPromotionReview,
  scanSkillVersionReview,
} from './scope.ts';

/**
 * Per-kind glue between a `Review` and its subject (D6): lock, apply with the change 2 / 3 / 9
 * code, undo on reject, scan again. Each apply re-checks the subject is still what was asked.
 */

/** Locks the subject rows before the review row (worker → skill → review). */
export async function lockSubject(tx: CompanyTx, review: ReviewRow): Promise<void> {
  if (review.workerId) await loadWorker(tx, review.workerId, 'update');
  if (review.skillId) await loadSkill(tx, review.skillId, 'update');
}

export async function applyReview(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  finalRisk: RiskLevel,
): Promise<Outcome<unknown>> {
  switch (review.kind) {
    case 'promotion':
      return review.workerId ? activateFromReview(tx, actor, review.workerId, review.id) : notFound;
    case 'skill_version':
      return review.skillId && review.skillVersionId
        ? applyVersionApproval(tx, actor, review.skillId, review.skillVersionId, finalRisk)
        : notFound;
    case 'skill_assignment':
      return review.workerId && review.skillId
        ? activateAssignment(tx, actor, review.workerId, review.skillId)
        : notFound;
    case 'grant_raise':
      return applyGrantRaise(tx, actor, review);
  }
}

/** Puts the subject back as before the request (spec reviews "Từ chối Review"). */
export async function rejectSubject(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  reason: string,
): Promise<Outcome<unknown>> {
  switch (review.kind) {
    case 'promotion':
      return review.workerId
        ? recordProposalReturned(tx, actor, review.workerId, review.id, reason)
        : ok(null);
    case 'skill_version':
      return review.skillId && review.skillVersionId
        ? applyVersionRejection(tx, actor, review.skillId, review.skillVersionId, reason)
        : ok(null);
    case 'skill_assignment':
      return review.workerId && review.skillId
        ? dropAssignmentRequest(tx, actor, review.workerId, review.skillId)
        : ok(null);
    case 'grant_raise':
      // The level never changed while the review waited (D2).
      return ok(null);
  }
}

/** A fresh scan of the review's subject as it is now; null when the subject is gone. */
export async function rescanSubject(tx: CompanyTx, review: ReviewRow): Promise<Scan | null> {
  const ctx = await scanContext(tx);
  switch (review.kind) {
    case 'promotion': {
      const worker = review.workerId ? await loadWorker(tx, review.workerId) : null;
      return worker ? scanPromotionReview(tx, worker, ctx) : null;
    }
    case 'skill_version': {
      const version = review.skillVersionId ? await versionById(tx, review.skillVersionId) : null;
      if (!version) return null;
      const scan = await scanSkillVersionReview(tx, version, ctx);
      return { ...scan, risk: maxRisk(scan.risk, version.proposedRisk) };
    }
    case 'skill_assignment': {
      const skill = review.skillId ? await loadSkill(tx, review.skillId) : null;
      const version = skill?.currentVersionId
        ? await versionById(tx, skill.currentVersionId)
        : null;
      return version ? scanAssignmentReview(tx, version, ctx) : null;
    }
    case 'grant_raise': {
      const worker = review.workerId ? await loadWorker(tx, review.workerId) : null;
      const { toLevel, connector } = review.subject;
      if (!worker || !review.resourceId || !toLevel || !connector) return null;
      return scanGrantReview(tx, worker, {
        resourceId: review.resourceId,
        connector,
        level: toLevel,
      });
    }
  }
}

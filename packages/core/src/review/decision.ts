import type { Role } from '../access/permissions.ts';
import type { RiskLevel } from '../skills/assignment-rules.ts';
import { type Finding, notableFindings, riskRank } from './rules.ts';

/** `Review` kinds and states (change add-review-and-scanner D2). */
export const REVIEW_KINDS = [
  'promotion',
  'skill_assignment',
  'skill_version',
  'grant_raise',
] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];

export const REVIEW_STATUSES = ['pending', 'approved', 'rejected', 'superseded'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const DECISION_MODES = ['quick', 'full'] as const;
export type DecisionMode = (typeof DECISION_MODES)[number];

export const REVIEW_NOTE_MIN = 10;
export const REVIEW_NOTE_MAX = 1000;
export const REVIEW_REJECT_REASON_MAX = 500;

/** The web shows "Duyệt nhanh" only when true (D6); the real check is `checkApproval`. */
export function quickApprove(risk: RiskLevel): boolean {
  return risk !== 'high';
}

export type ApprovalMissing =
  | 'viewed'
  | 'acknowledgements'
  | 'note'
  | 'scripts_viewed'
  | 'trial_run';

/** Script conditions of a review (change add-skill-scripts D7); facts read by the service. */
export interface ScriptConditions {
  readonly required: boolean;
  /** Every `scripts/` file of the version. */
  readonly files: readonly string[];
  /** Files the approver opened at the current scan revision. */
  readonly viewedByApprover: readonly string[];
  /** A `succeeded` trial run of this review at the current scan revision exists. */
  readonly succeededTrial: boolean;
}

export interface ApprovalInput {
  /** The system risk of the review (floor). */
  readonly risk: RiskLevel;
  /** Null when the review was copied from before change 11 and not yet scanned (D10). */
  readonly findings: readonly Finding[] | null;
  readonly scanRevision: number;
  readonly sentScanRevision: number;
  readonly sentRisk?: RiskLevel | undefined;
  readonly note?: string | undefined;
  readonly acknowledged?: readonly string[] | undefined;
  /** The caller opened the review's detail (`review_views`). */
  readonly viewed: boolean;
  readonly script?: ScriptConditions | undefined;
}

export type ApprovalCheck =
  | {
      readonly ok: true;
      readonly mode: DecisionMode;
      readonly finalRisk: RiskLevel;
      readonly acknowledged: readonly string[];
    }
  | { readonly ok: false; readonly code: 'scan_required' | 'review_changed' }
  | { readonly ok: false; readonly code: 'risk_below_floor' }
  | {
      readonly ok: false;
      readonly code: 'full_review_required';
      readonly missing: readonly ApprovalMissing[];
      readonly unacknowledged: readonly string[];
      /** Script files the approver has not opened yet (with `scripts_viewed`). */
      readonly unviewedScripts?: readonly string[];
    };

/**
 * Quick approval for low / medium; high needs the caller's own view, an acknowledgement of
 * every medium / high finding and a note of 10–1000 characters (D6, 0.2 #232). A review with
 * script conditions is never quick and also needs every script opened by the approver and a
 * succeeded trial run at the current scan (add-skill-scripts D7). Pure: the api applies the
 * decision only on `ok`.
 */
export function checkApproval(input: ApprovalInput): ApprovalCheck {
  if (input.findings === null) return { ok: false, code: 'scan_required' };
  if (input.sentScanRevision !== input.scanRevision) return { ok: false, code: 'review_changed' };
  if (input.sentRisk && riskRank(input.sentRisk) < riskRank(input.risk)) {
    return { ok: false, code: 'risk_below_floor' };
  }
  const finalRisk = input.sentRisk ?? input.risk;
  const script = input.script?.required ? input.script : null;
  if (!script && input.risk !== 'high' && finalRisk !== 'high') {
    return { ok: true, mode: 'quick', finalRisk, acknowledged: [] };
  }
  const sent = new Set(input.acknowledged ?? []);
  const unacknowledged = notableFindings(input.findings)
    .map((finding) => finding.id)
    .filter((id) => !sent.has(id));
  const note = input.note?.trim() ?? '';
  const missing: ApprovalMissing[] = [];
  if (!input.viewed) missing.push('viewed');
  if (unacknowledged.length > 0) missing.push('acknowledgements');
  if (note.length < REVIEW_NOTE_MIN) missing.push('note');
  const viewedScripts = new Set(script?.viewedByApprover ?? []);
  const unviewedScripts = (script?.files ?? []).filter((path) => !viewedScripts.has(path));
  if (unviewedScripts.length > 0) missing.push('scripts_viewed');
  if (script && !script.succeededTrial) missing.push('trial_run');
  if (missing.length > 0) {
    return {
      ok: false,
      code: 'full_review_required',
      missing,
      unacknowledged,
      ...(script ? { unviewedScripts } : {}),
    };
  }
  const known = new Set(input.findings.map((finding) => finding.id));
  return {
    ok: true,
    mode: 'full',
    finalRisk,
    acknowledged: [...sent].filter((id) => known.has(id)),
  };
}

/** Who sees a `Review` (spec reviews "Ai xem Review"). */
export interface ReviewViewer {
  readonly role: Role;
  readonly memberId: string;
  readonly departmentId: string | null;
}

export interface ReviewSubjectFacts {
  readonly kind: ReviewKind;
  /** The worker's department; null for `skill_version` (no worker). */
  readonly workerDepartmentId: string | null;
  readonly requestedByMemberId: string;
}

export function canViewReview(viewer: ReviewViewer, review: ReviewSubjectFacts): boolean {
  if (viewer.role === 'owner' || viewer.role === 'admin') return true;
  if (review.kind === 'skill_version') return review.requestedByMemberId === viewer.memberId;
  if (viewer.role !== 'manager') return false;
  return viewer.departmentId !== null && review.workerDepartmentId === viewer.departmentId;
}

import {
  type ApprovalMissing,
  type DecisionMode,
  type Finding,
  notableFindings,
  REVIEW_API_TEXTS,
  REVIEW_NOTE_MAX,
  REVIEW_NOTE_MIN,
  type ReviewKind,
  type ReviewStatus,
  riskRank,
  type Severity,
  type WorkerAlertKind,
} from '@dw/core/review';
import { RISK_LEVELS, type RiskLevel } from '@dw/core/skills';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { t, tf } from '../i18n/t.ts';
import { ApiError, api } from './api.ts';
import { GRANT_LEVELS, type GrantLevel, levelLabel } from './connectors.ts';
import { apiErrorMessage } from './form-errors.ts';
import { type ScriptSection, scriptConditions, trialPollInterval } from './review-scripts.ts';

/**
 * Review screen and worker alerts data layer (change add-review-ui, tasks 2.2). Shapes mirror
 * apps/api/src/routes/reviews.ts (`listView`), apps/api/src/reviews/service.ts (`ReviewView`)
 * and apps/api/src/routes/worker-alerts.ts (`alertView`).
 */

export const REVIEW_TABS = ['pending', 'done'] as const;
export type ReviewTab = (typeof REVIEW_TABS)[number];

export const REVIEW_PAGE_SIZE = 50;
/** The sidebar count refreshes on its own (design D7). */
export const REVIEW_COUNT_REFRESH_MS = 60_000;

export interface NamedRef {
  readonly id: string;
  readonly name: string | null;
}

export interface ReviewResource {
  readonly id: string;
  readonly title: string | null;
  readonly connector: string | null;
}

/** `subject` as stored; only the grant-raise fields are read by the screen. */
export interface ReviewSubject {
  readonly fromLevel?: GrantLevel | null;
  readonly toLevel?: GrantLevel;
  readonly connector?: string;
  readonly [key: string]: unknown;
}

export interface ReviewListItem {
  readonly id: string;
  readonly kind: ReviewKind;
  readonly status: ReviewStatus;
  readonly risk: RiskLevel;
  readonly finalRisk: RiskLevel | null;
  readonly decisionMode: DecisionMode | null;
  readonly rejectReason: string | null;
  readonly quickApprove: boolean;
  readonly counts: Readonly<Record<Severity, number>> | null;
  readonly worker: NamedRef | null;
  readonly skill: { readonly id: string; readonly title: string | null } | null;
  readonly skillVersionId: string | null;
  readonly resource: ReviewResource | null;
  readonly subject: ReviewSubject;
  readonly requestedBy: NamedRef;
  readonly decidedBy: NamedRef | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** The version has scripts (tag "Có script", add-skill-scripts-ui). */
  readonly hasScripts?: boolean;
}

export interface ReviewPage {
  readonly reviews: readonly ReviewListItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export type ReviewHistoryAction =
  | 'review.created'
  | 'review.approved'
  | 'review.rejected'
  | 'review.rescanned'
  | 'review.superseded';

export interface ReviewHistoryEntry {
  readonly action: ReviewHistoryAction;
  readonly mode: DecisionMode | null;
  readonly actor: NamedRef | null;
  readonly at: string;
}

export interface ReviewDetail {
  readonly id: string;
  readonly kind: ReviewKind;
  readonly status: ReviewStatus;
  readonly workerId: string | null;
  readonly skillId: string | null;
  readonly skillVersionId: string | null;
  readonly resourceId: string | null;
  readonly subject: ReviewSubject;
  readonly scanned: boolean;
  readonly scannerVersion: number | null;
  readonly scanRevision: number;
  readonly findings: readonly Finding[] | null;
  readonly counts: Readonly<Record<Severity, number>> | null;
  readonly risk: RiskLevel;
  readonly finalRisk: RiskLevel | null;
  readonly quickApprove: boolean;
  readonly canDecide: boolean;
  readonly viewedByMe: boolean;
  readonly decisionMode: DecisionMode | null;
  readonly note: string | null;
  readonly rejectReason: string | null;
  readonly acknowledged: readonly string[] | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly worker: {
    readonly id: string;
    readonly name: string;
    readonly avatarColor: number;
  } | null;
  readonly skill: { readonly id: string; readonly title: string | null } | null;
  readonly resource: ReviewResource | null;
  readonly requestedBy: NamedRef;
  readonly decidedBy: NamedRef | null;
  readonly history: readonly ReviewHistoryEntry[];
  /** Scripts, trial runs and fake files; null without scripts (add-skill-scripts-ui). */
  readonly script: ScriptSection | null;
}

export interface WorkerAlert {
  readonly id: string;
  readonly workerId: string;
  readonly kind: WorkerAlertKind;
  readonly title: string;
  readonly sentence: string;
  readonly day: string;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly resolvedBy: NamedRef | null;
  readonly note: string | null;
}

/* ---------- queries ---------- */

export function reviewListPath(tab: ReviewTab, kind: ReviewKind | null, offset = 0): string {
  const params = new URLSearchParams({
    status: tab === 'done' ? 'decided' : 'pending',
    limit: String(REVIEW_PAGE_SIZE),
  });
  if (kind) params.set('kind', kind);
  if (offset > 0) params.set('offset', String(offset));
  return `/api/reviews?${params.toString()}`;
}

export const reviewListQuery = (tab: ReviewTab, kind: ReviewKind | null) =>
  queryOptions({
    queryKey: ['reviews', 'list', tab, kind ?? 'all'],
    queryFn: () => api<ReviewPage>(reviewListPath(tab, kind)),
  });

export function fetchMoreReviews(
  tab: ReviewTab,
  kind: ReviewKind | null,
  offset: number,
): Promise<ReviewPage> {
  return api<ReviewPage>(reviewListPath(tab, kind, offset));
}

export const reviewDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ['reviews', 'detail', id],
    queryFn: () => api<ReviewDetail>(`/api/reviews/${encodeURIComponent(id)}`),
    // A running trial is followed every 2 s while the tab is visible (add-skill-scripts-ui D1).
    refetchInterval: (query) => trialPollInterval(query.state.data?.script),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

/** Owner / Admin only (design D7): the caller checks `can(role, 'review.decide')`. */
export const pendingCountQuery = queryOptions({
  queryKey: ['reviews', 'count'],
  queryFn: async () => (await api<ReviewPage>('/api/reviews?status=pending&limit=1')).total,
  refetchInterval: REVIEW_COUNT_REFRESH_MS,
  refetchOnWindowFocus: true,
});

export const workerReviewsQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['reviews', 'worker', workerId],
    queryFn: () => api<ReviewPage>(`/api/workers/${encodeURIComponent(workerId)}/reviews`),
  });

export const workerAlertsQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['worker-alerts', workerId],
    queryFn: () =>
      api<{ alerts: readonly WorkerAlert[] }>(
        `/api/workers/${encodeURIComponent(workerId)}/alerts`,
      ),
  });

/* ---------- mutations ---------- */

/** A decision changes the worker, its skills or its grants too (promotion, version, grant). */
function useInvalidateAfterDecision() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['reviews', 'workers', 'skills', 'grants'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
}

export interface ApproveBody {
  readonly scanRevision: number;
  readonly risk?: RiskLevel;
  readonly note?: string;
  readonly acknowledged?: readonly string[];
}

export function useApproveReview(id: string) {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: (body: ApproveBody) =>
      api<ReviewDetail>(`/api/reviews/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body,
      }),
    onSettled: invalidate,
  });
}

export function useRejectReview(id: string) {
  const invalidate = useInvalidateAfterDecision();
  return useMutation({
    mutationFn: (reason: string) =>
      api<ReviewDetail>(`/api/reviews/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: { reason },
      }),
    onSettled: invalidate,
  });
}

export function useRescanReview(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api<ReviewDetail>(`/api/reviews/${encodeURIComponent(id)}/rescan`, { method: 'POST' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['reviews'] }),
  });
}

export function useResolveAlert(workerId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { readonly alertId: string; readonly note?: string }) =>
      api<WorkerAlert>(`/api/worker-alerts/${encodeURIComponent(input.alertId)}/resolve`, {
        method: 'POST',
        body: input.note ? { note: input.note } : {},
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['worker-alerts', workerId] }),
  });
}

/* ---------- acknowledgements (design D4) ---------- */

export interface AckState {
  readonly key: string;
  readonly ids: ReadonlySet<string>;
}

const EMPTY: ReadonlySet<string> = new Set();

export function ackKey(reviewId: string, scanRevision: number): string {
  return `${reviewId}:${scanRevision}`;
}

/** The ids read for this scan; another scan of the same review starts empty. */
export function acknowledgedFor(state: AckState, key: string): ReadonlySet<string> {
  return state.key === key ? state.ids : EMPTY;
}

export function toggleAck(state: AckState, key: string, findingId: string): AckState {
  const ids = new Set(acknowledgedFor(state, key));
  if (ids.has(findingId)) ids.delete(findingId);
  else ids.add(findingId);
  return { key, ids };
}

/** "Đã đọc" ticks of the findings, kept in the page only and tied to `scanRevision`. */
export function useAcknowledgements(reviewId: string, scanRevision: number) {
  const key = ackKey(reviewId, scanRevision);
  const [state, setState] = useState<AckState>({ key, ids: EMPTY });
  const acknowledged = acknowledgedFor(state, key);
  const toggle = useCallback(
    (findingId: string) => setState((current) => toggleAck(current, key, findingId)),
    [key],
  );
  return { acknowledged, toggle };
}

/* ---------- pure helpers (unit-tested) ---------- */

export interface FullApprovalInput {
  readonly viewedByMe: boolean;
  readonly findings: readonly Finding[] | null;
  readonly acknowledged: ReadonlySet<string>;
  readonly note: string;
  /** Script conditions of the review (add-skill-scripts-ui); absent = none. */
  readonly script?: ScriptSection | null;
}

export interface FullApprovalState {
  readonly ready: boolean;
  readonly missing: readonly ApprovalMissing[];
  /** Medium / high findings not yet ticked. */
  readonly unread: number;
  readonly notable: number;
  /** Script files not opened by me at this scan. */
  readonly unviewedScripts: readonly string[];
}

/** What the "cần đủ ba điều" box still lacks; mirrors `checkApproval` (D4). */
export function fullApprovalReady(input: FullApprovalInput): FullApprovalState {
  const notable = notableFindings(input.findings ?? []);
  const unread = notable.filter((finding) => !input.acknowledged.has(finding.id)).length;
  const length = input.note.trim().length;
  const missing: ApprovalMissing[] = [];
  if (!input.viewedByMe) missing.push('viewed');
  if (input.findings === null || unread > 0) missing.push('acknowledgements');
  if (length < REVIEW_NOTE_MIN || length > REVIEW_NOTE_MAX) missing.push('note');
  const script = scriptConditions(input.script);
  missing.push(...script.missing);
  return {
    ready: missing.length === 0,
    missing,
    unread,
    notable: notable.length,
    unviewedScripts: script.unviewed,
  };
}

/** Levels the approver may choose: the system's level or higher (D5). */
/** Same rule as the API (`checkApproval`): full approval when either level is high. */
export function needsFullApproval(systemRisk: RiskLevel, finalRisk: RiskLevel): boolean {
  return systemRisk === 'high' || finalRisk === 'high';
}

export function allowedRisks(risk: RiskLevel): readonly RiskLevel[] {
  return RISK_LEVELS.filter((level) => riskRank(level) >= riskRank(risk));
}

function isGrantLevel(value: string | undefined): value is GrantLevel {
  return (GRANT_LEVELS as readonly string[]).includes(value ?? '');
}

/** "có: gửi · mô tả cần: soạn nháp" of an `excess_grant` finding (D2). */
export function excessGrantLabel(params: Readonly<Record<string, string>> | undefined): string {
  const connector = params?.connector ?? '';
  const has = isGrantLevel(params?.level) ? levelLabel(params.level, connector) : '—';
  const need = isGrantLevel(params?.expected)
    ? levelLabel(params.expected, connector)
    : t('reviews.finding.needNone');
  return tf('reviews.finding.excess', { has: has.toLowerCase(), need: need.toLowerCase() });
}

const REVIEW_ERROR_TEXTS: Readonly<Record<string, string>> = {
  scan_required: REVIEW_API_TEXTS.scanRequired,
  review_changed: REVIEW_API_TEXTS.reviewChanged,
  risk_below_floor: REVIEW_API_TEXTS.riskBelowFloor,
  full_review_required: REVIEW_API_TEXTS.fullReviewRequired,
  review_required: REVIEW_API_TEXTS.reviewRequired,
  not_pending: REVIEW_API_TEXTS.notPending,
  alert_resolved: t('alerts.resolve.already'),
};

/** The review API's own sentence for its error codes (D5), else the shared message. */
export function reviewErrorMessage(error: unknown): string {
  if (error instanceof ApiError && error.code in REVIEW_ERROR_TEXTS) {
    return REVIEW_ERROR_TEXTS[error.code] ?? apiErrorMessage(error);
  }
  return apiErrorMessage(error);
}

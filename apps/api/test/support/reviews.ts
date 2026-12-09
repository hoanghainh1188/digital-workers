import type { FastifyInstance } from 'fastify';
import { call } from './org.ts';

/** Helpers for reviews (change add-review-and-scanner). */

export const FULL_NOTE = 'Đã kiểm tra từng phát hiện với người phụ trách.';

export async function reviewDetail(app: FastifyInstance, cookie: string, id: string) {
  const res = await call(app, 'GET', `/api/reviews/${id}`, cookie);
  if (res.statusCode !== 200) throw new Error(`review: ${res.statusCode} ${res.body}`);
  return res.json();
}

/** Full approval (D6): open the detail, acknowledge every medium / high finding, write a note. */
export async function approveFully(
  app: FastifyInstance,
  cookie: string,
  id: string,
  extra: { risk?: 'low' | 'medium' | 'high' } = {},
) {
  let detail = await reviewDetail(app, cookie, id);
  if (detail.script?.required) {
    await passScriptConditions(app, cookie, id, detail);
    detail = await reviewDetail(app, cookie, id);
  }
  const acknowledged = (detail.findings ?? [])
    .filter((f: { severity: string }) => f.severity !== 'low')
    .map((f: { id: string }) => f.id);
  return call(app, 'POST', `/api/reviews/${id}/approve`, cookie, {
    scanRevision: detail.scanRevision,
    note: FULL_NOTE,
    acknowledged,
    ...extra,
  });
}

type ScriptDetail = {
  scanRevision: number;
  script: {
    files: { path: string; viewedByMe: boolean }[];
    trialRuns: { countsNow: boolean }[];
  };
};

/**
 * Script conditions (add-skill-scripts D7): open every script, then one trial run (the test
 * queue ends it as succeeded at once, see `autoFinishingTrials`).
 */
export async function passScriptConditions(
  app: FastifyInstance,
  cookie: string,
  id: string,
  detail: ScriptDetail,
) {
  for (const file of detail.script.files) {
    if (file.viewedByMe) continue;
    const res = await call(app, 'GET', `/api/reviews/${id}/scripts/${file.path}`, cookie);
    if (res.statusCode !== 200) throw new Error(`script: ${res.statusCode} ${res.body}`);
  }
  if (detail.script.trialRuns.some((run) => run.countsNow)) return;
  const res = await call(app, 'POST', `/api/reviews/${id}/trial-runs`, cookie, {
    script: detail.script.files[0]?.path,
    inputs: [],
    scanRevision: detail.scanRevision,
  });
  if (res.statusCode !== 202) throw new Error(`trial: ${res.statusCode} ${res.body}`);
}

/** The 409 `review_required` / 202 body's review id, or null. */
export function gateReviewId(res: { statusCode: number; json: () => unknown }): string | null {
  const body = res.json() as { reviewId?: string; error?: { details?: { reviewId?: string } } };
  if (res.statusCode === 202) return body.reviewId ?? null;
  if (res.statusCode === 409) return body.error?.details?.reviewId ?? null;
  return null;
}

/**
 * Runs a direct Owner / Admin action; when it answers with a review gate, approves that review
 * fully, as the review screen will (change 11b). Returns the final status code.
 */
export async function throughReview(
  app: FastifyInstance,
  cookie: string,
  action: () => Promise<{ statusCode: number; json: () => unknown; body: string }>,
): Promise<number> {
  const res = await action();
  const reviewId = gateReviewId(res);
  if (!reviewId) return res.statusCode;
  const approved = await approveFully(app, cookie, reviewId);
  if (approved.statusCode !== 200)
    throw new Error(`review: ${approved.statusCode} ${approved.body}`);
  return 200;
}

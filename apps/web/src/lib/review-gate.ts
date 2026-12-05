import { ApiError } from './api.ts';

/**
 * Old buttons meeting a review (change add-review-ui D6): a request that now waits for review
 * answers 202 `{ reviewId, status: 'pending' }`, a decision that needs a full review answers
 * 409 `review_required` with `details.reviewId` (apps/api/src/reviews/http.ts).
 */
export interface ReviewGate {
  readonly kind: 'pending' | 'review_required';
  readonly reviewId: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The gate in a success body or a thrown error; `null` for anything else. */
export function readReviewGate(value: unknown): ReviewGate | null {
  if (value instanceof ApiError) {
    const reviewId = record(value.info)?.reviewId;
    return value.status === 409 && value.code === 'review_required' && typeof reviewId === 'string'
      ? { kind: 'review_required', reviewId }
      : null;
  }
  const body = record(value);
  return body?.status === 'pending' && typeof body.reviewId === 'string'
    ? { kind: 'pending', reviewId: body.reviewId }
    : null;
}

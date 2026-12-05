import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import { readReviewGate } from './review-gate.ts';

describe('readReviewGate', () => {
  it('reads a 202 pending body', () => {
    expect(readReviewGate({ reviewId: 'r1', risk: 'medium', status: 'pending' })).toEqual({
      kind: 'pending',
      reviewId: 'r1',
    });
  });

  it('reads a 409 review_required error', () => {
    const error = new ApiError(409, 'review_required', { reviewId: 'r2', risk: 'high' });
    expect(readReviewGate(error)).toEqual({ kind: 'review_required', reviewId: 'r2' });
  });

  it('ignores other 409s, other errors and ordinary bodies', () => {
    expect(readReviewGate(new ApiError(409, 'review_changed', { reviewId: 'r3' }))).toBeNull();
    expect(readReviewGate(new ApiError(409, 'CONFLICT'))).toBeNull();
    expect(readReviewGate(new ApiError(400, 'review_required', { reviewId: 'r4' }))).toBeNull();
    expect(readReviewGate({ id: 'w1', status: 'active' })).toBeNull();
    expect(readReviewGate({ status: 'pending' })).toBeNull();
    expect(readReviewGate(null)).toBeNull();
    expect(readReviewGate(new Error('boom'))).toBeNull();
  });
});

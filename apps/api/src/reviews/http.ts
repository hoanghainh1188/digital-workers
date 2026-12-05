import { REVIEW_API_TEXTS } from '@dw/core';
import type { FastifyReply } from 'fastify';
import { isReviewGate } from './service.ts';

/**
 * Sends a route's success value, or the review gate in its place (D7): a request that waits
 * for review → 202 `{ reviewId, risk, status: 'pending' }`; a decision that needs a full
 * review → 409 `review_required` with the review id.
 */
export function sendOutcomeValue(reply: FastifyReply, value: unknown, status: number) {
  if (!isReviewGate(value)) return reply.status(status).send(value);
  if (value.reviewGate === 'pending') {
    return reply
      .status(202)
      .send({ reviewId: value.reviewId, risk: value.risk, status: 'pending' });
  }
  return reply.status(409).send({
    error: {
      code: 'review_required',
      message: REVIEW_API_TEXTS.reviewRequired,
      details: { reviewId: value.reviewId, risk: value.risk },
    },
  });
}

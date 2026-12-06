import { REVIEW_API_TEXTS } from '@dw/core/review';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowRight } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { type ReviewGate, readReviewGate } from '@/lib/review-gate';

/** "Đã gửi kiểm duyệt" / "cần kiểm duyệt đầy đủ" with a link to the review (design D6). */
export function ReviewGateNotice({
  gate,
  message,
}: {
  gate: ReviewGate;
  /** The flow's own words for a pending gate ("Đã gửi yêu cầu giao…"); generic otherwise. */
  message?: string | null;
}) {
  const text =
    gate.kind === 'pending'
      ? (message ?? t('reviews.gate.pending'))
      : REVIEW_API_TEXTS.reviewRequired;
  return (
    <Callout tone={gate.kind === 'pending' ? 'info' : 'warning'} role="status">
      <p>{text}</p>
      <Link
        to="/reviews/$id"
        params={{ id: gate.reviewId }}
        className="mt-1.5 inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline"
      >
        {t('reviews.gate.open')}
        <ArrowRight aria-hidden="true" className="size-3.5" />
      </Link>
    </Callout>
  );
}

/**
 * The gate of the last answer of an old button: `check(result or error)` keeps it and
 * refreshes the review lists when there is one, and says whether there was (design D6).
 */
export function useReviewGate() {
  const queryClient = useQueryClient();
  const [state, setState] = useState<{
    gate: ReviewGate | null;
    message: string | null;
  }>({ gate: null, message: null });
  const check = useCallback(
    (value: unknown, pendingMessage?: string): boolean => {
      const found = readReviewGate(value);
      setState({
        gate: found,
        message: found?.kind === 'pending' ? (pendingMessage ?? null) : null,
      });
      if (found) void queryClient.invalidateQueries({ queryKey: ['reviews'] });
      return found !== null;
    },
    [queryClient],
  );
  return { gate: state.gate, message: state.message, check };
}

import { REVIEW_REJECT_REASON_MAX } from '@dw/core/review';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { reviewErrorMessage, useRejectReview } from '@/lib/reviews';

/** "Từ chối kiểm duyệt này?" with a required reason of 1–500 characters (task 3.5). */
export function RejectDialog({
  open,
  onOpenChange,
  reviewId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reviewId: string;
}) {
  const [reason, setReason] = useState('');
  const reject = useRejectReview(reviewId);
  const id = `reject-review-${reviewId}`;
  const trimmed = reason.trim();

  function submit() {
    if (!trimmed) return;
    reject.mutate(trimmed, {
      onSuccess: () => {
        setReason('');
        onOpenChange(false);
      },
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reject.reset();
        onOpenChange(next);
      }}
      title={t('reviews.reject.title')}
      description={t('reviews.reject.lead')}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('reviews.reject.back')}
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={!trimmed || reject.isPending}
            onClick={submit}
          >
            {reject.isPending ? <Spinner /> : null}
            {t('reviews.reject.confirm')}
          </Button>
        </>
      }
    >
      {reject.error ? (
        <Callout tone="danger" role="alert">
          {reviewErrorMessage(reject.error)}
        </Callout>
      ) : null}
      <Field
        id={id}
        label={
          <>
            {t('reviews.reject.reason')}{' '}
            <span className="font-normal text-muted-foreground">
              {t('reviews.reject.reasonHint')}
            </span>
          </>
        }
        hint={tf('reviews.decide.counter', { n: reason.length, max: REVIEW_REJECT_REASON_MAX })}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            required
            maxLength={REVIEW_REJECT_REASON_MAX}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}

import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { useDecideApproval } from '@/lib/approvals';
import { apiErrorMessage } from '@/lib/form-errors';

const MAX_REASON = 500;

/** "Từ chối việc K7Q2?" with an optional reason sent to the assigner (task 7.3). */
export function RejectDialog({
  open,
  onOpenChange,
  approval,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  approval: {
    readonly id: string;
    readonly code: string;
    readonly worker: { readonly name: string };
  };
  onDone?: () => void;
}) {
  const [reason, setReason] = useState('');
  const decide = useDecideApproval(approval.id);
  const id = `reject-${approval.id}`;

  function submit() {
    decide.mutate(
      { kind: 'reject', reason: reason.trim() || undefined },
      {
        onSuccess: () => {
          setReason('');
          onOpenChange(false);
          onDone?.();
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) decide.reset();
        onOpenChange(next);
      }}
      title={tf('approvals.reject.title', { code: approval.code })}
      description={tf('approvals.reject.lead', { worker: approval.worker.name })}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('approvals.reject.back')}
          </Button>
          <Button type="button" variant="danger" disabled={decide.isPending} onClick={submit}>
            {decide.isPending ? <Spinner /> : null}
            {t('approvals.reject.confirm')}
          </Button>
        </>
      }
    >
      {decide.error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(decide.error)}
        </Callout>
      ) : null}
      <Field
        id={id}
        label={
          <>
            {t('approvals.reject.reason')}{' '}
            <span className="font-normal text-muted-foreground">
              {t('approvals.reject.reasonHint')}
            </span>
          </>
        }
      >
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            maxLength={MAX_REASON}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}

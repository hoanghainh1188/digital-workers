import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { reviewErrorMessage, useResolveAlert, type WorkerAlert } from '@/lib/reviews';

const NOTE_MAX = 500;

/**
 * "Đánh dấu đã xử lý?" with an optional note (task 4.2). Someone else resolving first (409
 * `alert_resolved`) closes the dialog: the list reloads and the card shows who did it.
 */
export function ResolveDialog({
  open,
  onOpenChange,
  alert,
  day,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alert: WorkerAlert;
  day: string;
}) {
  const [note, setNote] = useState('');
  const resolve = useResolveAlert(alert.workerId);
  const id = `resolve-${alert.id}`;

  function submit() {
    const trimmed = note.trim();
    resolve.mutate(
      { alertId: alert.id, ...(trimmed ? { note: trimmed } : {}) },
      {
        onSuccess: () => {
          setNote('');
          onOpenChange(false);
        },
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'alert_resolved') onOpenChange(false);
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resolve.reset();
        onOpenChange(next);
      }}
      title={t('alerts.resolve.title')}
      description={tf('alerts.resolve.lead', { title: alert.title, day })}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('alerts.resolve.back')}
          </Button>
          <Button type="button" disabled={resolve.isPending} onClick={submit}>
            {resolve.isPending ? <Spinner /> : null}
            {t('alerts.resolve')}
          </Button>
        </>
      }
    >
      {resolve.error ? (
        <Callout tone="danger" role="alert">
          {reviewErrorMessage(resolve.error)}
        </Callout>
      ) : null}
      <Field
        id={id}
        label={
          <>
            {t('alerts.resolve.note')}{' '}
            <span className="font-normal text-muted-foreground">
              {t('alerts.resolve.noteHint')}
            </span>
          </>
        }
        hint={tf('reviews.decide.counter', { n: note.length, max: NOTE_MAX })}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
    </Dialog>
  );
}

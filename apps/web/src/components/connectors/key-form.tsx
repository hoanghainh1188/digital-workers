import { type FormEvent, type ReactNode, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Textarea } from '@/components/ui/field';
import { t } from '@/i18n/t';
import { connectorErrorMessage, useConnectionMutation } from '@/lib/connectors';

/**
 * The pasted service account key (design D11). Sent once; the textarea is cleared on success
 * and the key never comes back from the API.
 */
export function KeyForm({
  connectorKey,
  id,
  submitLabel,
  onSaved,
  footer,
}: {
  connectorKey: string;
  id: string;
  submitLabel: string;
  onSaved?: () => void;
  /** Extra buttons next to submit (the dialog's "Huỷ"). */
  footer?: ReactNode;
}) {
  const [credentials, setCredentials] = useState('');
  const mutation = useConnectionMutation(connectorKey);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!credentials.trim()) return;
    mutation.mutate(
      { kind: 'save', credentials },
      {
        onSuccess: () => {
          setCredentials('');
          onSaved?.();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-3.5" aria-busy={mutation.isPending}>
      <Field id={id} label={t('connectors.key')} hint={t('connectors.key.hint')}>
        {(control) => (
          <Textarea
            {...control}
            rows={6}
            spellCheck={false}
            autoComplete="off"
            className="font-mono text-xs"
            value={credentials}
            onChange={(event) => setCredentials(event.target.value)}
            placeholder='{ "type": "service_account", … }'
          />
        )}
      </Field>
      {mutation.isError ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(mutation.error)}
        </Callout>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        {footer}
        <Button type="submit" disabled={mutation.isPending || !credentials.trim()}>
          {mutation.isPending ? <Spinner /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

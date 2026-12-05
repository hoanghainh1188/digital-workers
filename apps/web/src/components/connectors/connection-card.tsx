import { FileSpreadsheet } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { t, tf } from '@/i18n/t';
import {
  type ConnectorView,
  connectorErrorMessage,
  serviceAccountEmail,
  useConnectionMutation,
} from '@/lib/connectors';
import { CopyButton } from './copy-button.tsx';
import { KeyForm } from './key-form.tsx';

export const panel =
  'rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]';

const STEPS = [
  ['connectors.step1.title', 'connectors.step1.body'],
  ['connectors.step2.title', 'connectors.step2.body'],
  ['connectors.step3.title', 'connectors.step3.body'],
] as const;

export const checkedTime = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** The Google Sheets card of the Connector page (design D11). */
export function ConnectionCard({ connector }: { connector: ConnectorView }) {
  const { connection } = connector;
  return (
    <section aria-labelledby="sheets-title" className={panel}>
      <div className="mb-4 flex flex-wrap items-start gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-success-soft text-success-ink"
        >
          <FileSpreadsheet className="size-5.5" />
        </span>
        <div className="min-w-0 flex-1 basis-[13rem]">
          <h2 id="sheets-title" className="text-lg font-semibold tracking-[-0.01em]">
            {t('connectors.sheets.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('connectors.sheets.body')}</p>
        </div>
        {connection ? (
          <StatusBadge tone="success">{t('connectors.configured')}</StatusBadge>
        ) : (
          <StatusBadge tone="muted">{t('connectors.notConnected')}</StatusBadge>
        )}
      </div>
      {connection ? (
        <Connected connector={connector} />
      ) : (
        <NotConnected connectorKey={connector.key} />
      )}
    </section>
  );
}

function NotConnected({ connectorKey }: { connectorKey: string }) {
  return (
    <div className="grid gap-5 min-[861px]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <ol aria-label={t('connectors.steps.label')} className="grid content-start gap-3.5">
        {STEPS.map(([title, body], index) => (
          <li key={title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary-ink tabular-nums"
            >
              {index + 1}
            </span>
            <div>
              <b className="block text-sm font-semibold">{t(title)}</b>
              <small className="text-xs leading-relaxed text-muted-foreground">{t(body)}</small>
            </div>
          </li>
        ))}
      </ol>
      <KeyForm connectorKey={connectorKey} id="connect-key" submitLabel={t('connectors.connect')} />
    </div>
  );
}

type Open = 'replace' | 'remove' | null;

function Connected({ connector }: { connector: ConnectorView }) {
  const connection = connector.connection;
  const [open, setOpen] = useState<Open>(null);
  const [replacedFrom, setReplacedFrom] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);
  const verify = useConnectionMutation(connector.key);
  const remove = useConnectionMutation(connector.key);
  if (!connection) return null;
  const email = serviceAccountEmail(connection);
  const needsCheck = connection.status === 'needs_check';
  const emailChanged = replacedFrom !== null && email !== '' && replacedFrom !== email;

  return (
    <div className="grid gap-4">
      <dl className="grid gap-3 rounded-lg bg-canvas p-4 text-sm min-[641px]:grid-cols-[auto_minmax(0,1fr)] min-[641px]:gap-x-6">
        <dt className="text-muted-foreground">{t('connectors.email')}</dt>
        <dd className="flex min-w-0 flex-wrap items-center gap-2">
          <code
            className="rounded bg-background px-1.5 py-0.5 text-xs break-all"
            data-testid="service-account-email"
          >
            {email}
          </code>
          <CopyButton value={email} label={t('connectors.email')} />
        </dd>
        <dt className="text-muted-foreground">{t('connectors.status')}</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={needsCheck ? 'warning' : 'success'}>
            {t(`connectors.status.${connection.status}`)}
          </StatusBadge>
          <small className="text-xs text-muted-foreground">
            {tf('connectors.checkedAt', {
              time: checkedTime.format(new Date(connection.checkedAt)),
            })}
          </small>
        </dd>
      </dl>

      {needsCheck ? (
        <Callout tone="warning">{t('connectors.status.needs_check.body')}</Callout>
      ) : null}
      {emailChanged ? (
        <Callout tone="warning" role="status">
          {tf('connectors.replace.emailChanged', { email })}
        </Callout>
      ) : null}
      {verify.isError ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(verify.error)}
        </Callout>
      ) : verified && !needsCheck ? (
        <Callout tone="info" role="status">
          {t('connectors.verified')}
        </Callout>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={verify.isPending}
          onClick={() => {
            setVerified(false);
            verify.mutate({ kind: 'verify' }, { onSuccess: () => setVerified(true) });
          }}
        >
          {verify.isPending ? <Spinner /> : null}
          {t('connectors.verify')}
        </Button>
        <Button type="button" variant="outline" onClick={() => setOpen('replace')}>
          {t('connectors.replace')}
        </Button>
        <Button
          type="button"
          variant="dangerOutline"
          className="ml-auto"
          onClick={() => {
            remove.reset();
            setOpen('remove');
          }}
        >
          {t('connectors.remove')}
        </Button>
      </div>

      <Dialog
        open={open === 'replace'}
        onOpenChange={(next) => setOpen(next ? 'replace' : null)}
        title={t('connectors.replace.title')}
        description={t('connectors.replace.body')}
        wide
      >
        <KeyForm
          connectorKey={connector.key}
          id="replace-key"
          submitLabel={t('connectors.replace.save')}
          onSaved={() => {
            setReplacedFrom(email);
            setVerified(false);
            setOpen(null);
          }}
          footer={
            <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
              {t('connectors.cancel')}
            </Button>
          }
        />
      </Dialog>

      <Dialog
        open={open === 'remove'}
        onOpenChange={(next) => setOpen(next ? 'remove' : null)}
        role="alertdialog"
        title={t('connectors.remove.title')}
        description={tf('connectors.remove.body', {
          files: connection.files,
          grants: connection.grants,
        })}
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setOpen(null)}>
              {t('connectors.cancel')}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={remove.isPending}
              onClick={() => remove.mutate({ kind: 'remove' }, { onSuccess: () => setOpen(null) })}
            >
              {remove.isPending ? <Spinner /> : null}
              {t('connectors.remove.confirm')}
            </Button>
          </>
        }
      >
        <Callout tone="warning">{t('connectors.remove.identity')}</Callout>
        {remove.isError ? (
          <Callout tone="danger" role="alert">
            {connectorErrorMessage(remove.error)}
          </Callout>
        ) : null}
      </Dialog>
    </div>
  );
}

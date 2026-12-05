import { Mail } from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { t, tf } from '@/i18n/t';
import { type ConnectorView, connectorErrorMessage, useConnectionMutation } from '@/lib/connectors';
import { EMAIL, emailFormFrom, emptyEmailForm } from '@/lib/email-connector';
import { checkedTime, panel } from './connection-card.tsx';
import { EmailForm } from './email-form.tsx';

/** The Email card of the Connector page (change add-connector-email D11). */
export function EmailCard({ connector }: { connector: ConnectorView }) {
  const { connection } = connector;
  return (
    <section aria-labelledby="email-title" className={panel}>
      <div className="mb-4 flex flex-wrap items-start gap-3.5">
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-ink"
        >
          <Mail className="size-5.5" />
        </span>
        <div className="min-w-0 flex-1 basis-[13rem]">
          <h2 id="email-title" className="text-lg font-semibold tracking-[-0.01em]">
            {t('connectors.email.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('connectors.email.body')}</p>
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
        <EmailForm
          initial={emptyEmailForm()}
          idPrefix="email-connect"
          submitLabel={t('connectors.email.connect')}
        />
      )}
    </section>
  );
}

type Open = 'password' | 'remove' | null;

function Connected({ connector }: { connector: ConnectorView }) {
  const connection = connector.connection;
  const [open, setOpen] = useState<Open>(null);
  const [verified, setVerified] = useState(false);
  const verify = useConnectionMutation(EMAIL);
  const remove = useConnectionMutation(EMAIL);
  if (!connection) return null;
  const info = connection.publicInfo;
  const needsCheck = connection.status === 'needs_check';

  return (
    <div className="grid gap-4">
      <dl className="grid gap-3 rounded-lg bg-canvas p-4 text-sm min-[641px]:grid-cols-[auto_minmax(0,1fr)] min-[641px]:gap-x-6">
        <dt className="text-muted-foreground">{t('connectors.email.address')}</dt>
        <dd className="min-w-0 break-all font-medium" data-testid="email-address">
          {info.address}
        </dd>
        <dt className="text-muted-foreground">{t('connectors.email.servers')}</dt>
        <dd className="min-w-0 break-all">
          <code className="rounded bg-background px-1.5 py-0.5 text-xs">{info.imapHost}</code>
          {' · '}
          <code className="rounded bg-background px-1.5 py-0.5 text-xs">{info.smtpHost}</code>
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
        <Callout tone="warning">{t('connectors.email.status.needs_check.body')}</Callout>
      ) : null}
      {verify.isError ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(verify.error, EMAIL)}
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
        <Button type="button" variant="outline" onClick={() => setOpen('password')}>
          {t('connectors.email.changePassword')}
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
        open={open === 'password'}
        onOpenChange={(next) => setOpen(next ? 'password' : null)}
        title={t('connectors.email.changePassword.title')}
        description={t('connectors.email.changePassword.body')}
        wide
      >
        <EmailForm
          initial={emailFormFrom(info)}
          idPrefix="email-password"
          submitLabel={t('connectors.email.changePassword.save')}
          onSaved={() => {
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
        title={t('connectors.email.remove.title')}
        description={tf('connectors.email.remove.body', {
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
        <Callout tone="warning">{t('connectors.email.remove.identity')}</Callout>
        {remove.isError ? (
          <Callout tone="danger" role="alert">
            {connectorErrorMessage(remove.error, EMAIL)}
          </Callout>
        ) : null}
      </Dialog>
    </div>
  );
}

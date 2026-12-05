import { can } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import type { SignedInMe } from '@/components/app/app-shell';
import { PageHeader } from '@/components/app/page-header';
import { ConnectionCard } from '@/components/connectors/connection-card';
import { EmailCard } from '@/components/connectors/email-card';
import { FilesPanel } from '@/components/connectors/files-panel';
import { FiltersPanel } from '@/components/connectors/filters-panel';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import {
  type ConnectorView,
  connectorErrorMessage,
  connectorsQuery,
  GOOGLE_SHEETS,
} from '@/lib/connectors';
import { EMAIL } from '@/lib/email-connector';

/**
 * Connector page (change add-connector-google-sheets D11, add-connector-email D11): Owner and
 * Admin connect each connector and add the files / mail filters workers may use. Anyone else
 * gets a "no permission" page; the API answers them 403 as well.
 */
export function ConnectorsPage({ me }: { me: SignedInMe }) {
  const allowed = can(me.member.role, 'connector.manage') !== false;
  return (
    <>
      <PageHeader
        eyebrow={t('connectors.eyebrow')}
        title={t('connectors.title')}
        lead={t('connectors.lead')}
      />
      {allowed ? (
        <Connectors />
      ) : (
        <Callout tone="danger" role="alert">
          {t('connectors.forbidden')}
        </Callout>
      )}
    </>
  );
}

function Connectors() {
  const { data, error, isPending } = useQuery(connectorsQuery);
  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    return (
      <Callout tone="danger" role="alert">
        {connectorErrorMessage(error)}
      </Callout>
    );
  }
  return (
    <div className="grid gap-5">
      {data.connectors.map((connector) => (
        <ConnectorSection key={connector.key} connector={connector} />
      ))}
    </div>
  );
}

/** One connector's card and, once connected, its resources (files or mail filters). */
function ConnectorSection({ connector }: { connector: ConnectorView }) {
  if (connector.key === GOOGLE_SHEETS) {
    return (
      <>
        <ConnectionCard connector={connector} />
        {connector.connection ? <FilesPanel connector={connector} /> : null}
      </>
    );
  }
  if (connector.key === EMAIL) {
    return (
      <>
        <EmailCard connector={connector} />
        {connector.connection ? <FiltersPanel /> : null}
      </>
    );
  }
  return null;
}

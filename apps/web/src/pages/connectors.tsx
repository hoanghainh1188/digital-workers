import { can } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import type { SignedInMe } from '@/components/app/app-shell';
import { PageHeader } from '@/components/app/page-header';
import { ConnectionCard } from '@/components/connectors/connection-card';
import { FilesPanel } from '@/components/connectors/files-panel';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { connectorErrorMessage, connectorsQuery, GOOGLE_SHEETS } from '@/lib/connectors';

/**
 * Connector page (change add-connector-google-sheets D11): Owner and Admin connect Google
 * Sheets and add the files workers may use. Anyone else gets a "no permission" page; the API
 * answers them 403 as well.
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
  const sheets = data.connectors.find((connector) => connector.key === GOOGLE_SHEETS);
  if (!sheets) return null;
  return (
    <div className="grid gap-5">
      <ConnectionCard connector={sheets} />
      {sheets.connection ? <FilesPanel connector={sheets} /> : null}
    </div>
  );
}

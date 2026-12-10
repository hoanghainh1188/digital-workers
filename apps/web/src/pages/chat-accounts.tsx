import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { PageHeader } from '@/components/app/page-header';
import { LinkBox } from '@/components/channels/link-box';
import { AccountRows, UnlinkDialog } from '@/components/channels/linked-accounts';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { type LinkedAccount, linkKeys, myLinksQuery, unlinkMine } from '@/lib/channels';
import { apiErrorMessage } from '@/lib/form-errors';

/**
 * Tài khoản chat (docs/design/screens/channel-connect.html view "me", change
 * add-channel-telegram-ui D5): link one's own Telegram / Zalo account with the code a bot
 * sent, and see or remove one's own links. Every role; never another person's accounts.
 */
export function ChatAccountsPage({ me }: { me: SignedInMe }) {
  const client = useQueryClient();
  const links = useQuery(myLinksQuery);
  const [removing, setRemoving] = useState<LinkedAccount | null>(null);

  return (
    <>
      <PageHeader eyebrow={t('links.eyebrow')} title={t('links.title')} lead={t('links.lead')} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <LinkBox memberName={me.user.name} />
        <section
          className="grid content-start gap-2 rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]"
          aria-labelledby="linked-title"
        >
          <h2 id="linked-title" className="font-semibold">
            {t('links.list.title')}
          </h2>
          {links.isPending ? (
            <p className="text-sm text-muted-foreground">{t('app.loading')}</p>
          ) : links.error ? (
            <Callout tone="danger" role="alert">
              {apiErrorMessage(links.error)}
            </Callout>
          ) : links.data.length === 0 ? (
            <div className="grid justify-items-center gap-1 px-4 py-8 text-center text-sm text-muted-foreground">
              <b className="text-base text-foreground">{t('links.empty.title')}</b>
              {t('links.empty.body')}
            </div>
          ) : (
            <AccountRows accounts={links.data} onRemove={setRemoving} />
          )}
        </section>
      </div>
      {removing ? (
        <UnlinkDialog
          account={removing}
          owner={null}
          remove={(account) => unlinkMine(account.id)}
          onClose={() => setRemoving(null)}
          onRemoved={() => void client.invalidateQueries({ queryKey: linkKeys.mine })}
        />
      ) : null}
    </>
  );
}

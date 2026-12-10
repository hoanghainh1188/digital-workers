import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { t, tf } from '@/i18n/t';
import { type LinkedAccount, linkKeys, memberLinksQuery, unlinkMember } from '@/lib/channels';
import { apiErrorMessage } from '@/lib/form-errors';
import { AccountRows, UnlinkDialog } from './linked-accounts.tsx';

/**
 * "Tài khoản chat" of another member, from the Người dùng page row menu (design D6). Owner /
 * Admin only: the menu item is shown with `org.manage`, and the API answers 403 otherwise.
 */
export function MemberLinksDialog({
  member,
  onClose,
}: {
  member: { id: string; name: string };
  onClose: () => void;
}) {
  const client = useQueryClient();
  const links = useQuery(memberLinksQuery(member.id));
  const [removing, setRemoving] = useState<LinkedAccount | null>(null);

  if (removing) {
    return (
      <UnlinkDialog
        account={removing}
        owner={member.name}
        remove={(account) => unlinkMember(member.id, account.id)}
        onClose={() => setRemoving(null)}
        onRemoved={() => void client.invalidateQueries({ queryKey: linkKeys.member(member.id) })}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={tf('links.member.title', { name: member.name })}
      description={t('links.member.hint')}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {t('links.close')}
        </Button>
      }
    >
      {links.isPending ? (
        <p className="text-sm text-muted-foreground">{t('app.loading')}</p>
      ) : links.error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(links.error)}
        </Callout>
      ) : links.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tf('links.member.empty', { name: member.name })}
        </p>
      ) : (
        <AccountRows accounts={links.data} onRemove={setRemoving} />
      )}
    </Dialog>
  );
}

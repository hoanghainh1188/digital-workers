import { useMutation } from '@tanstack/react-query';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { accountHandle, channelErrorKey, type LinkedAccount } from '@/lib/channels';
import { formatShortDate } from '@/lib/workers';
import { ChannelMark } from './bot-card.tsx';

/**
 * Linked chat accounts (docs/design/screens/channel-connect.html, spec channel-screen "Tài
 * khoản đã ghép của tôi" and "Tài khoản chat của người khác"): one row per account, each with
 * Gỡ behind a confirm.
 */

export const APP_NAMES = { telegram: 'Telegram', zalo: 'Zalo' } as const;

/** "Telegram · @lan · dùng cho mọi bot · ghép 28/11". Pure for tests. */
export function accountLine(account: LinkedAccount): string {
  const parts: string[] = [APP_NAMES[account.kind]];
  const handle = accountHandle(account);
  if (handle) parts.push(handle);
  if (account.kind === 'telegram') parts.push(t('links.list.allBots'));
  else if (account.workerName) parts.push(tf('links.list.botOf', { worker: account.workerName }));
  else if (account.workerName === null) parts.push(t('links.list.botGone'));
  parts.push(tf('links.list.linkedAt', { date: formatShortDate(account.linkedAt) }));
  return parts.join(' · ');
}

/** The account as a dialog title names it: its handle, or its name when it has none. */
export function accountName(account: LinkedAccount): string {
  return accountHandle(account) ?? account.displayName;
}

export function AccountRows({
  accounts,
  onRemove,
}: {
  accounts: readonly LinkedAccount[];
  onRemove: (account: LinkedAccount) => void;
}) {
  return (
    <ul>
      {accounts.map((account) => (
        <li
          key={account.id}
          className="flex items-center gap-3 border-t px-1 py-3 first:border-t-0"
        >
          <ChannelMark kind={account.kind} small />
          <div className="mr-auto min-w-0">
            <b className="block truncate font-medium">{account.displayName}</b>
            <small className="block text-xs text-muted-foreground">{accountLine(account)}</small>
          </div>
          <Button
            variant="ghost"
            className="text-destructive-ink"
            aria-label={`${t('links.remove')} ${APP_NAMES[account.kind]} ${accountName(account)}`}
            onClick={() => onRemove(account)}
          >
            {t('links.remove')}
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Confirm before removing; `owner` names the member when it is not the viewer's own. */
export function UnlinkDialog({
  account,
  owner,
  remove,
  onClose,
  onRemoved,
}: {
  account: LinkedAccount;
  owner: string | null;
  remove: (account: LinkedAccount) => Promise<unknown>;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const mutation = useMutation({
    mutationFn: () => remove(account),
    onSuccess: () => {
      onRemoved();
      onClose();
    },
  });
  const values = { app: APP_NAMES[account.kind], account: accountName(account), name: owner ?? '' };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      role="alertdialog"
      title={tf(owner ? 'links.member.remove.title' : 'links.remove.title', values)}
      description={tf(owner ? 'links.member.remove.desc' : 'links.remove.desc', values)}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('channels.cancel')}
          </Button>
          <Button variant="danger" disabled={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? <Spinner /> : null}
            {t('links.remove')}
          </Button>
        </>
      }
    >
      {mutation.error ? (
        <Callout tone="danger" role="alert">
          {t(
            mutation.error instanceof ApiError
              ? channelErrorKey(mutation.error.code)
              : 'channels.error.generic',
          )}
        </Callout>
      ) : null}
    </Dialog>
  );
}

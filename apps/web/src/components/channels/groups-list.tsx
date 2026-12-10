import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  channelErrorKey,
  channelKeys,
  decideGroup,
  type GroupAction,
  type GroupView,
  groupsQuery,
  leftReasonKey,
} from '@/lib/channels';
import { formatShortDate } from '@/lib/workers';
import { cardClass } from './bot-card.tsx';

/**
 * Telegram groups of one bot, in three parts (spec channel-screen "Nhóm Telegram trên web",
 * 0.2 #327): pending with Đăng ký / Từ chối, registered with Huỷ đăng ký behind a confirm,
 * left folded with the reason.
 */

export interface GroupParts {
  readonly pending: readonly GroupView[];
  readonly registered: readonly GroupView[];
  readonly left: readonly GroupView[];
}

export function splitGroups(groups: readonly GroupView[]): GroupParts {
  return {
    pending: groups.filter((g) => g.status === 'pending'),
    registered: groups.filter((g) => g.status === 'registered'),
    left: groups.filter((g) => g.status === 'left' || g.status === 'rejected'),
  };
}

const rowClass =
  'flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-1 py-3 first:border-t-0 max-[520px]:flex-col max-[520px]:items-start';

export function GroupsList({ workerId, botUsername }: { workerId: string; botUsername: string }) {
  const client = useQueryClient();
  const groups = useQuery(groupsQuery(workerId));
  const [confirming, setConfirming] = useState<GroupView | null>(null);
  const [changed, setChanged] = useState(false);
  const decide = useMutation({
    mutationFn: ({ group, action }: { group: GroupView; action: GroupAction }) =>
      decideGroup(workerId, group.id, action),
    onSuccess: () => setChanged(false),
    onError: () => setChanged(true),
    onSettled: () => {
      setConfirming(null);
      void client.invalidateQueries({ queryKey: channelKeys.all(workerId) });
    },
  });
  const act = (group: GroupView, action: GroupAction) => decide.mutate({ group, action });
  const busy = (group: GroupView) => decide.isPending && decide.variables?.group.id === group.id;

  if (groups.isPending) {
    return <p className="text-sm text-muted-foreground">{t('channels.loading')}</p>;
  }
  if (groups.error) {
    return (
      <Callout tone="danger" role="alert">
        {t(
          groups.error instanceof ApiError
            ? channelErrorKey(groups.error.code)
            : 'channels.error.generic',
        )}
      </Callout>
    );
  }
  const parts = splitGroups(groups.data);

  return (
    <section className={cardClass} aria-labelledby="groups-title">
      <div>
        <h2 id="groups-title" className="font-semibold">
          {t('channels.groups.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('channels.groups.hint')}</p>
      </div>
      {changed && decide.error ? (
        <Callout tone="warning" role="alert">
          {t(
            decide.error instanceof ApiError
              ? channelErrorKey(decide.error.code)
              : 'channels.error.generic',
          )}
        </Callout>
      ) : null}
      {groups.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {tf('channels.groups.empty', { username: botUsername })}
        </p>
      ) : null}

      {parts.pending.length > 0 ? (
        <GroupPart title={tf('channels.groups.pending', { n: parts.pending.length })}>
          {parts.pending.map((group) => (
            <li key={group.id} className={rowClass}>
              <div className="mr-auto min-w-0">
                <b className="font-medium">{group.title}</b>
                <small className="block text-xs text-muted-foreground">
                  {tf('channels.group.addedAt', { when: formatShortDate(group.createdAt) })}
                </small>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" disabled={busy(group)} onClick={() => act(group, 'reject')}>
                  {t('channels.group.reject')}
                </Button>
                <Button disabled={busy(group)} onClick={() => act(group, 'register')}>
                  {busy(group) ? <Spinner /> : null}
                  {t('channels.group.register')}
                </Button>
              </div>
            </li>
          ))}
        </GroupPart>
      ) : null}

      {parts.registered.length > 0 ? (
        <GroupPart title={tf('channels.groups.registered', { n: parts.registered.length })}>
          {parts.registered.map((group) => (
            <li key={group.id} className={rowClass}>
              <div className="mr-auto min-w-0">
                <b className="font-medium">{group.title}</b>
                {group.decidedAt ? (
                  <small className="block text-xs text-muted-foreground">
                    {tf('channels.group.registeredAt', { when: formatShortDate(group.decidedAt) })}
                  </small>
                ) : null}
              </div>
              <Button variant="outline" onClick={() => setConfirming(group)}>
                {t('channels.group.unregister')}
              </Button>
            </li>
          ))}
        </GroupPart>
      ) : null}

      {parts.left.length > 0 ? (
        <details className="group">
          <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {tf('channels.groups.left', { n: parts.left.length })}
          </summary>
          <ul className="mt-2">
            {parts.left.map((group) => (
              <li key={group.id} className={rowClass}>
                <div className="min-w-0">
                  <b className="font-medium text-muted-foreground">{group.title}</b>
                  <small className="block text-xs text-muted-foreground">
                    {t(leftReasonKey(group))}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {confirming ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null);
          }}
          role="alertdialog"
          title={tf('channels.unregister.title', { title: confirming.title })}
          description={t('channels.unregister.desc')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirming(null)}>
                {t('channels.cancel')}
              </Button>
              <Button
                variant="danger"
                disabled={decide.isPending}
                onClick={() => act(confirming, 'unregister')}
              >
                {decide.isPending ? <Spinner /> : null}
                {t('channels.unregister.confirm')}
              </Button>
            </>
          }
        />
      ) : null}
    </section>
  );
}

function GroupPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      <ul className="mt-1">{children}</ul>
    </div>
  );
}

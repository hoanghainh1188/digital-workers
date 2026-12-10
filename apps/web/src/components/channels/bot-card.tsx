import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare, Send } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  type BotView,
  botQuery,
  botState,
  type ChannelKind,
  channelErrorKey,
  channelKeys,
  checkBot,
  connectBot,
  countGroups,
  disconnectBot,
  type GroupCounts,
  groupsQuery,
} from '@/lib/channels';
import { formatShortDate } from '@/lib/workers';

/**
 * One channel card for Owner / Admin (docs/design/screens/channel-connect.html, spec
 * channel-screen "Gắn bot trên web", "Trạng thái bot trên web", "Kiểm tra lại và gỡ bot").
 */

export const cardClass =
  'grid content-start gap-4 rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]';

export interface CardWorker {
  readonly id: string;
  readonly name: string;
  readonly offboarded: boolean;
}

const APP_NAME: Readonly<Record<ChannelKind, string>> = { telegram: 'Telegram', zalo: 'Zalo' };

export function ChannelMark({ kind, small = false }: { kind: ChannelKind; small?: boolean }) {
  const Icon = kind === 'telegram' ? Send : MessageSquare;
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center text-white shadow-[var(--shadow-sm)] ${small ? 'size-9 rounded-[10px]' : 'size-10 rounded-xl'} ${kind === 'telegram' ? 'bg-[linear-gradient(160deg,oklch(70%_0.14_235),oklch(58%_0.16_245))]' : 'bg-[linear-gradient(160deg,oklch(62%_0.19_258),oklch(50%_0.2_262))]'}`}
    >
      <Icon className="size-5" />
    </span>
  );
}

export function botHandle(kind: ChannelKind, username: string): string {
  return kind === 'telegram' ? `@${username}` : tf('channels.bot.zaloHandle', { username });
}

/** Stable pieces, pure so they render in tests without a query client. */
export function BotDetails({
  bot,
  groups,
  offboarded,
}: {
  bot: BotView;
  groups: GroupCounts | null;
  offboarded: boolean;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-lg bg-canvas px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="min-w-0">
        <b className="font-semibold">{bot.botName}</b>
        <div className="truncate text-sm text-primary-ink">
          {botHandle(bot.kind, bot.botUsername)}
        </div>
      </div>
      {bot.kind === 'telegram' && bot.status !== 'error' && !offboarded ? (
        <Button asChild variant="outline">
          <a href={`https://t.me/${bot.botUsername}`} target="_blank" rel="noreferrer">
            {t('channels.bot.open')}
          </a>
        </Button>
      ) : (
        <span />
      )}
      <dl className="col-span-2 mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        {bot.connectedAt ? (
          <>
            <dt className="text-muted-foreground">{t('channels.bot.connectedAt')}</dt>
            <dd>{formatShortDate(bot.connectedAt)}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t('channels.bot.token')}</dt>
        <dd>{t('channels.bot.tokenSet')}</dd>
        {groups ? (
          <>
            <dt className="text-muted-foreground">{t('channels.bot.groups')}</dt>
            <dd>{tf('channels.bot.groupCount', { ...groups })}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

/** Warning under a connected bot: privacy mode, revoked token, unverified Zalo webhook. */
export function BotWarnings({ bot, workerName }: { bot: BotView; workerName: string }) {
  if (bot.status === 'error') {
    return (
      <Callout tone="danger">
        {tf('channels.error.state', { app: APP_NAME[bot.kind], worker: workerName })}
      </Callout>
    );
  }
  if (bot.warning === 'webhook_unverified') {
    return <Callout tone="warning">{t('channels.unverified')}</Callout>;
  }
  if (bot.privacyWarning) {
    return (
      <Callout tone="warning">
        {tf('channels.privacy', { worker: workerName, username: bot.botUsername })}
      </Callout>
    );
  }
  return null;
}

export function StateBadge({ bot, offboarded }: { bot: BotView | null; offboarded: boolean }) {
  if (!bot)
    return (
      <StatusBadge tone="muted" dot={false}>
        {t('channels.state.none')}
      </StatusBadge>
    );
  if (offboarded) {
    return (
      <StatusBadge tone="muted" dot={false}>
        {t('channels.state.offOnly')}
      </StatusBadge>
    );
  }
  const state = botState(bot);
  return <StatusBadge tone={state.tone}>{t(state.label)}</StatusBadge>;
}

function errorText(error: unknown, kind: ChannelKind): string {
  return t(
    error instanceof ApiError ? channelErrorKey(error.code, kind) : 'channels.error.generic',
  );
}

export function BotCard({ kind, worker }: { kind: ChannelKind; worker: CardWorker }) {
  const client = useQueryClient();
  const bot = useQuery(botQuery(worker.id, kind));
  const connected = bot.data ?? null;
  const groups = useQuery({
    ...groupsQuery(worker.id),
    enabled: kind === 'telegram' && connected !== null,
  });
  // The check answer carries the Zalo webhook warning; GET does not (change 12 D6).
  const [checked, setChecked] = useState<BotView | null>(null);
  const [removing, setRemoving] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: channelKeys.all(worker.id) });
  const check = useMutation({
    mutationFn: () => checkBot(worker.id, kind),
    onSuccess: (view) => {
      setChecked(view);
      void refresh();
    },
    // NO_CHANNEL: removed elsewhere; the sentence says the page was reloaded (design D4).
    onError: () => void refresh(),
  });
  const shown =
    connected && checked?.status === connected.status ? { ...connected, ...checked } : connected;
  const counts = kind === 'telegram' && groups.data ? countGroups(groups.data) : null;

  return (
    <section className={cardClass} aria-labelledby={`${kind}-title`}>
      <div className="flex items-center gap-3">
        <ChannelMark kind={kind} />
        <h2 id={`${kind}-title`} className="mr-auto font-semibold">
          {APP_NAME[kind]}
        </h2>
        {bot.isPending ? null : <StateBadge bot={shown} offboarded={worker.offboarded} />}
      </div>
      {kind === 'zalo' ? (
        <p className="text-sm text-muted-foreground">{t('channels.zalo.sub')}</p>
      ) : null}

      {bot.isPending ? (
        <p className="text-sm text-muted-foreground">{t('channels.loading')}</p>
      ) : bot.error ? (
        <Callout tone="danger" role="alert">
          {errorText(bot.error, kind)}
        </Callout>
      ) : shown === null ? (
        worker.offboarded ? (
          <EmptyCard kind={kind} variant="off" workerName={worker.name} />
        ) : (
          <BotSetup
            kind={kind}
            worker={worker}
            onConnected={(view) => {
              setChecked(view);
              void refresh();
            }}
          />
        )
      ) : (
        <>
          <BotDetails bot={shown} groups={counts} offboarded={worker.offboarded} />
          {worker.offboarded ? null : <BotWarnings bot={shown} workerName={worker.name} />}
          {check.error ? (
            <Callout tone="danger" role="alert">
              {errorText(check.error, kind)}
            </Callout>
          ) : check.isSuccess ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t('channels.bot.rechecked')}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {worker.offboarded ? null : (
              <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
                {check.isPending ? <Spinner /> : null}
                {t('channels.bot.recheck')}
              </Button>
            )}
            <Button
              variant="ghost"
              className="text-destructive-ink"
              onClick={() => setRemoving(true)}
            >
              {t('channels.bot.remove')}
            </Button>
          </div>
          <RemoveBotDialog
            open={removing}
            onClose={() => setRemoving(false)}
            bot={shown}
            workerId={worker.id}
            workerName={worker.name}
            groups={counts}
            onRemoved={() => {
              setChecked(null);
              void refresh();
            }}
          />
        </>
      )}
    </section>
  );
}

export function EmptyCard({
  kind,
  variant,
  workerName,
}: {
  kind: ChannelKind;
  variant: 'viewer' | 'off';
  workerName: string;
}) {
  return (
    <div className="grid justify-items-center gap-1 px-4 py-8 text-center text-sm text-muted-foreground">
      <b className="text-base text-foreground">{t(`channels.empty.${variant}.title.${kind}`)}</b>
      {tf(`channels.empty.${variant}.body`, { worker: workerName })}
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-2.5 text-sm">
      <span
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-full bg-muted text-xs font-semibold text-muted-foreground"
      >
        {n}
      </span>
      <div className="min-w-0">{children}</div>
    </li>
  );
}

/**
 * Not connected yet: how to make the bot, then the token. The token is sent with a plain call,
 * never a mutation, and the field is emptied whatever the answer (design D3).
 */
function BotSetup({
  kind,
  worker,
  onConnected,
}: {
  kind: ChannelKind;
  worker: CardWorker;
  onConnected: (view: BotView) => void;
}) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const suggested = worker.name;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (token.trim() === '' || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      onConnected(await connectBot(worker.id, kind, token.trim()));
    } catch (failure) {
      setError(errorText(failure, kind));
    } finally {
      setToken('');
      setBusy(false);
    }
  }

  const tokenStep = (
    <form onSubmit={onSubmit} className="grid gap-2" autoComplete="off">
      <Field
        id={`${kind}-token`}
        label={t(`channels.setup.token.${kind}`)}
        hint={t('channels.setup.token.hint')}
        error={error}
      >
        {(props) => (
          <div className="flex gap-2 max-[520px]:flex-col">
            <Input
              {...props}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={kind === 'telegram' ? '123456789:AA…' : ''}
            />
            <Button type="submit" disabled={busy || token.trim() === ''}>
              {busy ? <Spinner /> : null}
              {t(busy ? 'channels.setup.submitting' : 'channels.setup.submit')}
            </Button>
          </div>
        )}
      </Field>
    </form>
  );

  if (kind === 'zalo') {
    return (
      <ol className="grid gap-3">
        <Step n={1}>{tf('channels.setup.zalo.step1', { name: suggested })}</Step>
        <Step n={2}>{tokenStep}</Step>
      </ol>
    );
  }
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t('channels.setup.telegram.intro')}</p>
      <ol className="grid gap-3">
        <Step n={1}>
          {tf('channels.setup.telegram.step1', { name: suggested })}
          <small className="mt-0.5 block text-xs text-muted-foreground">
            {t('channels.setup.telegram.step1.hint')}
          </small>
        </Step>
        <Step n={2}>
          {t('channels.setup.telegram.step2')}
          <small className="mt-0.5 block text-xs text-muted-foreground">
            {t('channels.setup.telegram.step2.hint')}
          </small>
        </Step>
        <Step n={3}>{tokenStep}</Step>
      </ol>
    </div>
  );
}

/** What removing the bot does, per channel (0.2 #326). Pure for tests. */
export function removeLines(bot: Pick<BotView, 'kind'>, groups: GroupCounts | null): string[] {
  if (bot.kind === 'zalo') {
    return [
      t('channels.remove.zalo.token'),
      t('channels.remove.zalo.links'),
      t('channels.remove.zalo.other'),
    ];
  }
  return [
    t('channels.remove.telegram.token'),
    tf('channels.remove.telegram.groups', {
      registered: groups?.registered ?? 0,
      pending: groups?.pending ?? 0,
    }),
    t('channels.remove.telegram.links'),
  ];
}

function RemoveBotDialog({
  open,
  onClose,
  bot,
  workerId,
  workerName,
  groups,
  onRemoved,
}: {
  open: boolean;
  onClose: () => void;
  bot: BotView;
  workerId: string;
  workerName: string;
  groups: GroupCounts | null;
  onRemoved: () => void;
}) {
  const remove = useMutation({
    mutationFn: () => disconnectBot(workerId, bot.kind),
    onSuccess: () => {
      onClose();
      onRemoved();
    },
    onError: () => onRemoved(),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          remove.reset();
          onClose();
        }
      }}
      role="alertdialog"
      title={tf('channels.remove.title', { app: APP_NAME[bot.kind], worker: workerName })}
      description={
        bot.kind === 'telegram'
          ? tf('channels.remove.telegram.desc', { username: bot.botUsername })
          : tf('channels.remove.zalo.desc', { name: bot.botName })
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('channels.cancel')}
          </Button>
          <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {remove.isPending ? <Spinner /> : null}
            {t('channels.remove.confirm')}
          </Button>
        </>
      }
    >
      <ol className="grid gap-3">
        {removeLines(bot, groups).map((line, index) => (
          <Step key={line} n={index + 1}>
            {line}
          </Step>
        ))}
      </ol>
      {remove.error ? (
        <Callout tone="danger" role="alert">
          {errorText(remove.error, bot.kind)}
        </Callout>
      ) : null}
    </Dialog>
  );
}

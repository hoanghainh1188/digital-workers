import { queryOptions } from '@tanstack/react-query';
import type { MessageKey } from '../i18n/vi.ts';
import { api } from './api.ts';

/**
 * Chat channels on the web (change add-channel-telegram-ui). Shapes mirror
 * apps/api/src/channels/{bots,brief,groups}.ts. Tokens never pass through here except in
 * `connectBot`, which is a plain call, not a mutation, so the token is not kept in the
 * query client's mutation cache (design D3).
 */

export type ChannelKind = 'telegram' | 'zalo';

export interface BotView {
  readonly kind: ChannelKind;
  readonly status: 'pending' | 'active' | 'error' | 'disconnected';
  readonly botName: string;
  readonly botUsername: string;
  readonly tokenConfigured: boolean;
  readonly canReadAllGroupMessages: boolean;
  readonly privacyWarning: boolean;
  readonly connectedAt: string | null;
  readonly warning?: 'webhook_unverified';
}

export interface ChannelBrief {
  readonly status: 'pending' | 'active' | 'error';
  readonly botName: string;
  readonly botUsername: string;
}

export interface ChannelBriefs {
  readonly telegram: ChannelBrief | null;
  readonly zalo: ChannelBrief | null;
}

export type GroupStatus = 'pending' | 'registered' | 'rejected' | 'left';
export type GroupAction = 'register' | 'reject' | 'unregister';

export interface GroupView {
  readonly id: string;
  readonly title: string;
  readonly status: GroupStatus;
  readonly leftReason: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

const workerPath = (workerId: string) => `/api/workers/${encodeURIComponent(workerId)}/channels`;

/* ---------- queries ---------- */

export const channelKeys = {
  all: (workerId: string) => ['worker-channels', workerId] as const,
  bot: (workerId: string, kind: ChannelKind) => ['worker-channels', workerId, kind] as const,
  groups: (workerId: string) => ['worker-channels', workerId, 'groups'] as const,
  briefs: (workerId: string) => ['worker-channels', workerId, 'briefs'] as const,
};

/** Owner / Admin: the full bot view of one kind (null when none is connected). */
export const botQuery = (workerId: string, kind: ChannelKind) =>
  queryOptions({
    queryKey: channelKeys.bot(workerId, kind),
    queryFn: async () => {
      const body = await api<Partial<Record<ChannelKind, BotView | null>>>(
        `${workerPath(workerId)}/${kind}`,
      );
      return body[kind] ?? null;
    },
  });

export const groupsQuery = (workerId: string) =>
  queryOptions({
    queryKey: channelKeys.groups(workerId),
    queryFn: async () =>
      (await api<{ groups: GroupView[] }>(`${workerPath(workerId)}/telegram/groups`)).groups,
  });

/** Everyone else who may see the worker: name, username and status only (D1). */
export const briefsQuery = (workerId: string) =>
  queryOptions({
    queryKey: channelKeys.briefs(workerId),
    queryFn: () => api<ChannelBriefs>(workerPath(workerId)),
  });

/* ---------- actions ---------- */

/** Telegram connects with POST, Zalo with PUT (changes 6 and 12). */
export function connectBot(workerId: string, kind: ChannelKind, token: string): Promise<BotView> {
  return api<BotView>(`${workerPath(workerId)}/${kind}`, {
    method: kind === 'telegram' ? 'POST' : 'PUT',
    body: { token },
  });
}

export const checkBot = (workerId: string, kind: ChannelKind) =>
  api<BotView>(`${workerPath(workerId)}/${kind}/check`, { method: 'POST' });

export const disconnectBot = (workerId: string, kind: ChannelKind) =>
  api<null>(`${workerPath(workerId)}/${kind}`, { method: 'DELETE' });

export const decideGroup = (workerId: string, groupId: string, action: GroupAction) =>
  api<GroupView>(
    `${workerPath(workerId)}/telegram/groups/${encodeURIComponent(groupId)}/${action}`,
    { method: 'POST' },
  );

/* ---------- labels ---------- */

export type BotTone = 'success' | 'warning' | 'danger' | 'muted';

export interface BotState {
  readonly label: MessageKey;
  readonly tone: BotTone;
}

/** The badge of a connected bot (spec channel-screen "Trạng thái bot trên web"). */
export function botState(bot: Pick<BotView, 'status' | 'privacyWarning' | 'warning'>): BotState {
  if (bot.status === 'error') return { label: 'channels.state.error', tone: 'danger' };
  if (bot.warning === 'webhook_unverified') {
    return { label: 'channels.state.unverified', tone: 'warning' };
  }
  if (bot.privacyWarning) return { label: 'channels.state.privacy', tone: 'warning' };
  if (bot.status === 'pending') return { label: 'channels.state.pending', tone: 'muted' };
  return { label: 'channels.state.active', tone: 'success' };
}

export interface GroupCounts {
  readonly registered: number;
  readonly pending: number;
}

/** "2 nhóm đã đăng ký · 1 nhóm chờ", counted from the loaded list (0.2 #325). */
export function countGroups(groups: readonly Pick<GroupView, 'status'>[]): GroupCounts {
  return {
    registered: groups.filter((g) => g.status === 'registered').length,
    pending: groups.filter((g) => g.status === 'pending').length,
  };
}

export const LEFT_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  disconnected: 'channels.group.left.disconnected',
  kicked: 'channels.group.left.kicked',
  offboarded: 'channels.group.left.offboarded',
  pending_expired: 'channels.group.left.pending_expired',
  pending_limit: 'channels.group.left.pending_limit',
};

/** Why a group is in the "Đã rời" part; rejected groups and unknown reasons get a plain line. */
export function leftReasonKey(group: Pick<GroupView, 'status' | 'leftReason'>): MessageKey {
  if (group.status === 'rejected') return 'channels.group.left.rejected';
  return (group.leftReason && LEFT_REASON_KEYS[group.leftReason]) || 'channels.group.left.other';
}

/* ---------- errors ---------- */

/** API code → sentence (design D4). Never show a raw code. */
export const CHANNEL_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  TOKEN_INVALID: 'channels.error.TOKEN_INVALID',
  NOT_A_BOT: 'channels.error.TOKEN_INVALID',
  BOT_IN_USE: 'channels.error.BOT_IN_USE',
  CHANNEL_EXISTS: 'channels.error.CHANNEL_EXISTS',
  WORKER_OFFBOARDED: 'channels.error.WORKER_OFFBOARDED',
  TELEGRAM_UNAVAILABLE: 'channels.error.TELEGRAM_UNAVAILABLE',
  ZALO_UNAVAILABLE: 'channels.error.ZALO_UNAVAILABLE',
  PUBLIC_URL_NOT_CONFIGURED: 'channels.error.PUBLIC_URL',
  PUBLIC_URL_NOT_HTTPS: 'channels.error.PUBLIC_URL',
  NO_CHANNEL: 'channels.error.CHANGED',
  GROUP_STATE: 'channels.error.CHANGED',
  NOT_FOUND: 'channels.error.CHANGED',
  CODE_INVALID: 'channels.error.CODE_INVALID',
  ACCOUNT_TAKEN: 'channels.error.ACCOUNT_TAKEN',
  TOO_MANY_ATTEMPTS: 'channels.error.TOO_MANY_ATTEMPTS',
};

/** A token error from Zalo says "Zalo", from Telegram "Telegram". */
export function channelErrorKey(code: string, kind?: ChannelKind): MessageKey {
  if ((code === 'TOKEN_INVALID' || code === 'NOT_A_BOT') && kind === 'zalo') {
    return 'channels.error.TOKEN_INVALID_ZALO';
  }
  return CHANNEL_ERROR_KEYS[code] ?? 'channels.error.generic';
}

/* ---------- linked chat accounts (design D5, D6) ---------- */

export interface LinkPreview {
  readonly kind: ChannelKind;
  readonly displayName: string;
  readonly username: string | null;
  readonly expiresAt: string;
  /** Zalo links are per bot: whose bot sent the code. */
  readonly workerName?: string;
}

export interface LinkedAccount {
  readonly id: string;
  readonly kind: ChannelKind;
  readonly displayName: string;
  readonly username: string | null;
  readonly linkedAt: string;
  /** Zalo: the worker using the bot now, or null when the bot is not connected. */
  readonly workerName?: string | null;
}

export const LINK_CODE_LENGTH = 8;

/** What the person types or pastes → upper case, no spaces or hyphens, at most 8 characters. */
export function normalizeCodeInput(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').slice(0, LINK_CODE_LENGTH);
}

export const linkKeys = {
  mine: ['channel-links', 'me'] as const,
  member: (memberId: string) => ['channel-links', 'member', memberId] as const,
};

export const myLinksQuery = queryOptions({
  queryKey: linkKeys.mine,
  queryFn: async () => (await api<{ links: LinkedAccount[] }>('/api/me/channel-links')).links,
});

export const memberLinksQuery = (memberId: string) =>
  queryOptions({
    queryKey: linkKeys.member(memberId),
    queryFn: async () =>
      (
        await api<{ links: LinkedAccount[] }>(
          `/api/members/${encodeURIComponent(memberId)}/channel-links`,
        )
      ).links,
  });

export const previewLink = (code: string) =>
  api<LinkPreview>('/api/me/channel-links/preview', { method: 'POST', body: { code } });

export const linkAccount = (code: string) =>
  api<LinkedAccount>('/api/me/channel-links', { method: 'POST', body: { code } });

export const unlinkMine = (linkId: string) =>
  api<null>(`/api/me/channel-links/${encodeURIComponent(linkId)}`, { method: 'DELETE' });

export const unlinkMember = (memberId: string, linkId: string) =>
  api<null>(
    `/api/members/${encodeURIComponent(memberId)}/channel-links/${encodeURIComponent(linkId)}`,
    { method: 'DELETE' },
  );

/** "@lan_nguyen" on Telegram; Zalo has no public username, so its name alone. */
export function accountHandle(account: Pick<LinkedAccount, 'kind' | 'username'>): string | null {
  if (!account.username) return null;
  return account.kind === 'telegram' ? `@${account.username}` : account.username;
}

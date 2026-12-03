import { queryOptions } from '@tanstack/react-query';
import { api } from './api.ts';
import type { ApprovalStatus } from './approvals.ts';

/** Web chat data layer (change add-webchat-ui, design D1, D4, D5). */

/** One message (server order is `seq`, never `createdAt`). */
export interface ChatMessage {
  readonly id: string;
  readonly seq: number;
  readonly role: 'user' | 'worker' | 'notice' | 'approval';
  readonly content: string;
  readonly createdAt: string;
  readonly taskId: string | null;
  /** The sender's id of a user message (0.2 #135): drops the pending copy. */
  readonly clientMessageId: string | null;
  /** Colour of a notice, decided by the server (0.2 #166); null for other roles. */
  readonly noticeKind: 'stop' | 'warn' | null;
  /** `approval` cards only (change add-approval-inbox 8.3): state and the viewer's right. */
  readonly approval?: ChatApprovalCard | null;
  /** The instruction of a scheduled Task (change add-schedules 6.4): "08:00, Thứ 2 – Thứ 6". */
  readonly schedule?: { readonly label: string } | null;
}

export interface ChatApprovalCard {
  readonly id: string;
  readonly code: string;
  readonly status: ApprovalStatus;
  readonly canDecide: boolean;
}

export interface ChatConversation {
  readonly id: string;
  readonly workerId: string;
  readonly status: 'open' | 'closed';
  readonly createdAt: string;
}

export interface RosterWorker {
  readonly id: string;
  readonly name: string;
  readonly avatarColor: number;
  readonly status: 'probation' | 'active' | 'suspended';
  readonly departmentId: string;
  readonly departmentName: string;
  readonly managerName: string | null;
  readonly lastMessage: {
    readonly content: string;
    readonly role: ChatMessage['role'];
    readonly createdAt: string;
  } | null;
}

export interface Roster {
  readonly workers: readonly RosterWorker[];
  /** Owner / Admin only: probation workers they are not testing (0.2 #121). */
  readonly probationHints: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/** Text of one message (0.2 #133). */
export const MAX_MESSAGE_LENGTH = 4000;
/** Page size of the catch-up read after every `subscribed` (0.2 #168). */
export const SYNC_PAGE_LIMIT = 200;

export const chatWorkersQuery = queryOptions({
  queryKey: ['chat', 'workers'],
  queryFn: () => api<Roster>('/api/chat/workers'),
});

/** Opens (or with `fresh`, replaces) the caller's conversation with a worker. */
export function openConversation(workerId: string, fresh = false): Promise<ChatConversation> {
  return api<ChatConversation>(`/api/chat/workers/${encodeURIComponent(workerId)}/conversations`, {
    method: 'POST',
    body: { fresh },
  });
}

/** One page of messages after `after` (all from the start without it). */
export async function fetchMessages(
  conversationId: string,
  options: { readonly after?: string | null; readonly limit?: number } = {},
): Promise<ChatMessage[]> {
  const params = new URLSearchParams({ limit: String(options.limit ?? SYNC_PAGE_LIMIT) });
  if (options.after) params.set('after', options.after);
  const { messages } = await api<{ messages: ChatMessage[] }>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages?${params}`,
  );
  return messages;
}

export interface SendResult {
  readonly message: ChatMessage;
  readonly notice: ChatMessage | null;
}

export function sendChatMessage(
  conversationId: string,
  text: string,
  clientMessageId: string,
): Promise<SendResult> {
  return api<SendResult>(`/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: 'POST',
    body: { text, clientMessageId },
  });
}

/** Adds messages by `id`, keeps `seq` order, never duplicates (design D3). */
export function mergeMessages(
  current: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): ChatMessage[] {
  if (incoming.length === 0) return [...current];
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/** A worker's text as plain blocks: paragraphs and simple `- ` / `* ` lists (design D5). */
export type TextBlock =
  | { readonly kind: 'paragraph'; readonly lines: readonly string[] }
  | { readonly kind: 'list'; readonly items: readonly string[] };

const LIST_ITEM = /^\s*[-*]\s+(.*)$/;

/**
 * Splits a worker's text into paragraphs (blank-line separated, line breaks kept) and
 * bullet lists. Returns data only: the caller renders text nodes, never HTML, and links
 * stay plain text.
 */
export function parseWorkerText(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let lines: string[] = [];
  let items: string[] = [];
  const flush = () => {
    if (lines.length) blocks.push({ kind: 'paragraph', lines });
    if (items.length) blocks.push({ kind: 'list', items });
    lines = [];
    items = [];
  };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const item = LIST_ITEM.exec(raw);
    if (raw.trim() === '') {
      flush();
    } else if (item) {
      if (lines.length) flush();
      items.push(item[1] ?? '');
    } else {
      if (items.length) flush();
      lines.push(raw);
    }
  }
  flush();
  return blocks;
}

const VN_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const dayKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const timeFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** `yyyy-MM-dd` of an instant in Vietnam time. */
export function vnDayKey(at: string | Date): string {
  return dayKeyFormat.format(new Date(at));
}

/** `HH:mm` in Vietnam time. */
export function vnTime(at: string | Date): string {
  return timeFormat.format(new Date(at));
}

/** "today" / "yesterday" / `dd/MM/yyyy` for a day key, relative to `now` (Vietnam time). */
export function dayLabel(dayKey: string, now: Date): 'today' | 'yesterday' | string {
  const today = vnDayKey(now);
  if (dayKey === today) return 'today';
  if (dayKey === vnDayKey(new Date(now.getTime() - 86_400_000))) return 'yesterday';
  const [year, month, day] = dayKey.split('-');
  return `${day}/${month}/${year}`;
}

/** Roster time: `HH:mm` today, "yesterday", else `dd/MM`. */
export function rosterTime(at: string, now: Date): 'yesterday' | string {
  const label = dayLabel(vnDayKey(at), now);
  if (label === 'today') return vnTime(at);
  if (label === 'yesterday') return label;
  return label.slice(0, 5);
}

/** Groups messages by Vietnam day, keeping order. */
export function groupByDay<T extends { readonly createdAt: string }>(
  list: readonly T[],
): Array<{ readonly day: string; readonly items: T[] }> {
  const groups: Array<{ day: string; items: T[] }> = [];
  for (const item of list) {
    const day = vnDayKey(item.createdAt);
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

/** Vietnamese number format for the character count ("4.000"). */
export function formatCount(value: number): string {
  return new Intl.NumberFormat('vi-VN').format(value);
}

/** Case- and accent-insensitive name search ("an" finds "Ân"). */
export function matchesName(name: string, query: string): boolean {
  const fold = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  return fold(name).includes(fold(query.trim()));
}

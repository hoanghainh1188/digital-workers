/**
 * The chat-channel contract (design D10, spec channel-adapter). Web chat (change 5),
 * Telegram (change 6) and Zalo (change 12) implement it; the runtime knows only these
 * types, never a channel's SDK.
 */

export type ChannelKind = 'web' | 'telegram' | 'zalo';

/** A message from any channel, normalised at the API edge (`parseWebhook` per channel). */
export interface IncomingMessage {
  readonly kind: ChannelKind;
  /** From the WorkerChannel / session — never from the message content. */
  readonly companyId: string;
  readonly workerId: string;
  readonly chat: { readonly type: 'direct' | 'group'; readonly externalId: string };
  /** `memberId` is null until the sender's account is linked. */
  readonly sender: { readonly externalId: string; readonly memberId: string | null };
  readonly text: string;
  /** Always true in 1:1 chats; in groups, a mention or a reply to the worker. */
  readonly addressedToWorker: boolean;
  readonly externalMessageId: string;
  readonly receivedAt: Date;
}

export interface ChannelTarget {
  readonly kind: ChannelKind;
  readonly companyId: string;
  readonly workerId: string;
  /** Web: the conversation id. */
  readonly chatExternalId: string;
}

export type OutgoingRole = 'worker' | 'notice';

export interface OutgoingMessage {
  readonly text: string;
  /** A worker answer or a fixed system notice (shown differently, spec web-chat). */
  readonly role: OutgoingRole;
  /** The Task the message answers, when there is one. */
  readonly taskId: string | null;
  readonly replyToExternalId?: string;
}

export interface ChannelCapabilities {
  readonly groups: boolean;
  readonly buttons: boolean;
  readonly files: boolean;
}

/**
 * An approval request (change add-approval-inbox D8, D11). Telegram: a private message with
 * buttons whose data is `ap:<approval id>:<a|c|x|r>` only — never content (spec channel-telegram
 * "Nút duyệt trên Telegram"). Web: an `approval` card in the conversation.
 */
export interface ApprovalCard {
  readonly approvalId: string;
  readonly text: string;
  /** `decide`: Đồng ý / Từ chối (+ web link); `confirm`: Gửi / Thôi (#192); `none`: no buttons. */
  readonly buttons: 'decide' | 'confirm' | 'none';
  /** "Xem đủ / sửa trên web" — shown only for an https:// link (Telegram refuses others). */
  readonly webUrl?: string;
  /** Web cards: the Task the card belongs to. */
  readonly taskId?: string | null;
}

export interface ApprovalDestination {
  readonly companyId: string;
  /** Telegram: the person's chat id; web: the conversation id. */
  readonly chatExternalId: string;
  /** Telegram: the worker's bot. */
  readonly workerChannelId?: string;
}

export type ApprovalSendResult =
  | { readonly delivered: true; readonly externalId: string }
  | { readonly delivered: false; readonly error: string };

export interface ChannelAdapter {
  readonly kind: ChannelKind;
  /** Web 8000, Telegram 4096, Zalo 2000. */
  readonly maxTextLength: number;
  readonly capabilities: ChannelCapabilities;
  /** Sends `message`, split into parts of at most `maxTextLength` (splitText). */
  readonly send: (
    target: ChannelTarget,
    message: OutgoingMessage,
  ) => Promise<{
    readonly externalIds: string[];
    /** Chat apps: false when a part could not be delivered (design D1a). */
    readonly delivered?: boolean;
    /** Chat apps: how many parts arrived (a private answer may arrive only in part). */
    readonly deliveredParts?: number;
  }>;
  /** "Đang làm…" */
  readonly sendTyping: (target: ChannelTarget) => Promise<void>;
  /** Channels with buttons (Telegram, web card): an approval request. */
  readonly sendApproval?: (
    to: ApprovalDestination,
    card: ApprovalCard,
  ) => Promise<ApprovalSendResult>;
  /** Edits a request sent before (result, confirm step, buttons removed). Best effort. */
  readonly updateApproval?: (
    to: ApprovalDestination,
    externalId: string,
    card: ApprovalCard,
  ) => Promise<boolean>;
}

import type { ChatEvent, ChatMessageWithTask, SkillBuilderEvent } from '@dw/db';
import { type NoticeKindView, noticeKindOf } from './notice-kind.ts';

/** What the server pushes to a subscribed socket (design D3). */
export type ServerFrame =
  | { readonly type: 'subscribed'; readonly conversationId: string }
  | { readonly type: 'message'; readonly conversationId: string; readonly message: MessageView }
  | { readonly type: 'typing'; readonly conversationId: string }
  /** A skill builder turn or trial finished (change add-skill-builder-vi D4): reload the session. */
  | {
      readonly type: 'builder';
      readonly sessionId: string;
      readonly kind: SkillBuilderEvent['kind'];
    }
  | { readonly type: 'error'; readonly code: string };

export interface MessageView {
  readonly id: string;
  /** Order within the conversation (commit order). Clients sort by this. */
  readonly seq: number;
  readonly role: ChatMessageWithTask['role'];
  readonly content: string;
  readonly createdAt: string;
  readonly taskId: string | null;
  /** The sender's id for a web message, so a page can drop its pending copy (review #62). */
  readonly clientMessageId: string | null;
  /** Colour of a notice, decided by the server (0.2 #166). Null for other roles. */
  readonly noticeKind: NoticeKindView;
  /** `approval` cards (change add-approval-inbox 6.4): state and the viewer's right to decide. */
  readonly approval: ApprovalCardView | null;
  /**
   * `user` messages of a scheduled Task (change add-schedules D5): the schedule's label as it
   * was when the run was created, so it still reads after the schedule is deleted.
   */
  readonly schedule: { readonly label: string } | null;
}

export interface ApprovalCardView {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly canDecide: boolean;
}

/** A message as read for one viewer: cards carry their Approval's state. */
export type ViewedMessage = ChatMessageWithTask & { readonly approval?: ApprovalCardView | null };

export function messageView(message: ViewedMessage): MessageView {
  return {
    id: message.id,
    seq: message.seq,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt.toISOString(),
    taskId: message.taskId,
    clientMessageId: message.clientMessageId,
    noticeKind: noticeKindOf(message.role, message.taskStatus, message.taskId !== null),
    approval: message.role === 'approval' ? (message.approval ?? null) : null,
    schedule:
      message.role === 'user' && message.scheduleLabel ? { label: message.scheduleLabel } : null,
  };
}

export interface Subscriber {
  readonly memberId: string;
  readonly companyId: string;
  readonly send: (frame: ServerFrame) => void;
}

/**
 * Who follows which conversation in this api process. A socket is added only after its
 * subscription passed the permission check (routes/chat.ts).
 */
export function createChatHub(deps: {
  readonly readMessage: (companyId: string, messageId: string) => Promise<ViewedMessage | null>;
  readonly onError: (error: unknown) => void;
}) {
  const byConversation = new Map<string, Set<Subscriber>>();
  // Skill builder sessions: added only for the session's own member (routes/chat-ws.ts).
  const bySession = new Map<string, Set<Subscriber>>();
  // One chain per conversation: frames go out in NOTIFY order (= commit order).
  const chains = new Map<string, Promise<void>>();

  return {
    add(conversationId: string, subscriber: Subscriber): void {
      const set = byConversation.get(conversationId) ?? new Set<Subscriber>();
      set.add(subscriber);
      byConversation.set(conversationId, set);
    },
    addBuilder(sessionId: string, subscriber: Subscriber): void {
      const set = bySession.get(sessionId) ?? new Set<Subscriber>();
      set.add(subscriber);
      bySession.set(sessionId, set);
    },
    removeAll(subscriber: Subscriber): void {
      for (const map of [byConversation, bySession]) {
        for (const [key, set] of map) {
          set.delete(subscriber);
          if (set.size === 0) map.delete(key);
        }
      }
    },
    /** A builder NOTIFY: tells the session's member, on every socket that follows it. */
    dispatchBuilder(event: SkillBuilderEvent): void {
      for (const sub of bySession.get(event.sessionId) ?? []) {
        if (sub.companyId !== event.companyId || sub.memberId !== event.memberId) continue;
        sub.send({ type: 'builder', sessionId: event.sessionId, kind: event.kind });
      }
    },
    subscribers(conversationId: string): number {
      return byConversation.get(conversationId)?.size ?? 0;
    },
    /** Called for every NOTIFY: reads the message inside its company and fans it out. */
    dispatch(event: ChatEvent): void {
      const set = byConversation.get(event.conversationId);
      if (!set || set.size === 0) return;
      const targets = [...set].filter((sub) => sub.companyId === event.companyId);
      const previous = chains.get(event.conversationId) ?? Promise.resolve();
      const next = previous
        .then(async () => {
          if (event.event === 'typing') {
            for (const sub of targets)
              sub.send({ type: 'typing', conversationId: event.conversationId });
            return;
          }
          if (!event.messageId) return;
          const message = await deps.readMessage(event.companyId, event.messageId);
          if (!message) return;
          const frame: ServerFrame = {
            type: 'message',
            conversationId: event.conversationId,
            message: messageView(message),
          };
          for (const sub of targets) sub.send(frame);
        })
        .catch(deps.onError);
      chains.set(event.conversationId, next);
      void next.then(() => {
        if (chains.get(event.conversationId) === next) chains.delete(event.conversationId);
      });
    },
  };
}

export type ChatHub = ReturnType<typeof createChatHub>;

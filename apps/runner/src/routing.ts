import type { ChannelAdapter, ChannelKind, ChannelTarget } from '@dw/channels';
import {
  type ConversationRow,
  conversationById,
  type Database,
  type TaskRow,
  withCompany,
} from '@dw/db';

/** Where a Task's conversation lives: its adapter and target (change add-channel-telegram D1). */
export interface Route {
  readonly adapter: ChannelAdapter;
  readonly target: ChannelTarget;
  readonly conversation: ConversationRow | null;
}

export interface RouterDeps {
  readonly database: Pick<Database, 'db'>;
  /** Web chat, and the default for a conversation whose channel is not in `channels`. */
  readonly channel: ChannelAdapter;
  readonly channels?: Partial<Record<ChannelKind, ChannelAdapter>>;
}

export function createRouter(deps: RouterDeps): (task: TaskRow) => Promise<Route> {
  return async (task) => {
    const conversation = task.conversationId
      ? await withCompany(deps.database, task.companyId, (tx) =>
          conversationById(tx, task.conversationId ?? ''),
        )
      : null;
    const adapter = (conversation && deps.channels?.[conversation.kind]) || deps.channel;
    return {
      adapter,
      conversation,
      target: {
        kind: adapter.kind,
        companyId: task.companyId,
        workerId: task.workerId,
        chatExternalId: task.conversationId ?? '',
      },
    };
  };
}

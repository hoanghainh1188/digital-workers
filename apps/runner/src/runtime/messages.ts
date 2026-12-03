import { wrapData } from '@dw/core';
import type { ChatMessage } from '@dw/db';
import type { ModelMessage } from '@dw/llm';

/**
 * History + the Task's grouped messages as model turns (design D4, D8.3): user messages →
 * `user`, worker answers → `assistant`, consecutive turns of one role merged, starting
 * with a user turn. In 1:1 web chat the person's own messages are the request: not wrapped
 * in <data> (D8.4).
 */
export function toModelMessages(
  history: readonly ChatMessage[],
  taskMessages: readonly ChatMessage[],
  /**
   * Group conversations (change add-channel-telegram D10, FR-05-07): only this member's
   * messages are requests; everyone else's are data from the group.
   */
  group?: { readonly requesterMemberId: string | null },
): ModelMessage[] {
  const turns: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const message of [...history, ...taskMessages]) {
    if (message.role === 'notice' || message.role === 'approval') continue;
    const role = message.role === 'user' ? 'user' : 'assistant';
    const text =
      group && message.role === 'user' && message.senderMemberId !== group.requesterMemberId
        ? wrapData('telegram-group', message.content)
        : message.content;
    const last = turns.at(-1);
    if (last?.role === role) last.text = `${last.text}\n${text}`;
    else turns.push({ role, text });
  }
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns.map((turn) => ({ role: turn.role, content: turn.text }));
}

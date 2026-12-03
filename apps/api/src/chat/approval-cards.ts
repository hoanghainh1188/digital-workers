import {
  approvalById,
  type ChatMessageWithTask,
  type CompanyTx,
  conversationById,
  memberCanDecide,
  taskById,
} from '@dw/db';
import type { ViewedMessage } from './hub.ts';

/**
 * Adds the Approval's state to `approval` cards (change add-approval-inbox 6.4, spec web-chat
 * "Thẻ duyệt trong web chat"): buttons only while pending and only for someone who may decide
 * now. Read inside the viewer's company, so another company's card can never be filled.
 */
export async function withApprovalCards(
  tx: CompanyTx,
  messages: readonly ChatMessageWithTask[],
  viewerMemberId: string,
): Promise<ViewedMessage[]> {
  const viewed: ViewedMessage[] = [];
  for (const message of messages) {
    if (message.role !== 'approval' || !message.approvalId) {
      viewed.push(message);
      continue;
    }
    const approval = await approvalById(tx, message.approvalId);
    viewed.push({
      ...message,
      approval: approval
        ? {
            id: approval.id,
            code: approval.code,
            status: approval.status,
            canDecide: await memberCanDecide(tx, approval, viewerMemberId),
          }
        : null,
    });
  }
  return viewed;
}

/** For pushes: the viewer of a web conversation is its member (that of the card's Task). */
export async function withApprovalCard(
  tx: CompanyTx,
  message: ChatMessageWithTask | null,
): Promise<ViewedMessage | null> {
  if (message?.role !== 'approval' || !message.taskId) return message;
  const task = await taskById(tx, message.taskId);
  const conversation = task?.conversationId
    ? await conversationById(tx, task.conversationId)
    : null;
  const [viewed] = await withApprovalCards(tx, [message], conversation?.memberId ?? '');
  return viewed ?? null;
}

import { TELEGRAM_APPROVAL_TEXTS } from '@dw/core';
import type { ApprovalCard } from './types.ts';

/**
 * Telegram buttons of an approval request (change add-approval-inbox D11, 0.2 #192). The
 * callback data holds the Approval id and the choice only (≤ 41 bytes of Telegram's 64):
 * `a` Đồng ý → confirm step, `c` Gửi (approve), `x` Thôi (back), `r` Từ chối.
 */
export const APPROVAL_CALLBACK_PREFIX = 'ap';
export type ApprovalChoice = 'a' | 'c' | 'x' | 'r';

const CALLBACK = /^ap:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([acxr])$/;

export function approvalCallbackData(approvalId: string, choice: ApprovalChoice): string {
  return `${APPROVAL_CALLBACK_PREFIX}:${approvalId}:${choice}`;
}

export function parseApprovalCallback(
  data: string | undefined,
): { readonly approvalId: string; readonly choice: ApprovalChoice } | null {
  const match = CALLBACK.exec(data ?? '');
  if (!match?.[1] || !match[2]) return null;
  return { approvalId: match[1], choice: match[2] as ApprovalChoice };
}

type Button = { text: string; callback_data: string } | { text: string; url: string };

/** The inline keyboard of a card; undefined = no buttons (the message is edited to plain text). */
export function approvalKeyboard(card: ApprovalCard): { inline_keyboard: Button[][] } | undefined {
  const t = TELEGRAM_APPROVAL_TEXTS;
  if (card.buttons === 'confirm') {
    return {
      inline_keyboard: [
        [
          { text: t.sendButton, callback_data: approvalCallbackData(card.approvalId, 'c') },
          { text: t.backButton, callback_data: approvalCallbackData(card.approvalId, 'x') },
        ],
      ],
    };
  }
  if (card.buttons === 'decide') {
    const rows: Button[][] = [
      [
        { text: t.approveButton, callback_data: approvalCallbackData(card.approvalId, 'a') },
        { text: t.rejectButton, callback_data: approvalCallbackData(card.approvalId, 'r') },
      ],
    ];
    if (card.webUrl?.startsWith('https://')) rows.push([{ text: t.webButton, url: card.webUrl }]);
    return { inline_keyboard: rows };
  }
  return undefined;
}

import { TELEGRAM_APPROVAL_TEXTS } from '@dw/core';
import { MORNING_REPORT_TEXTS } from './morning-report/texts.vi.ts';
import type { ApprovalCard } from './types.ts';

/**
 * Telegram buttons of an approval request (change add-approval-inbox D11, 0.2 #192). The
 * callback data holds the Approval id and the choice only (≤ 41 bytes of Telegram's 64):
 * `a` Đồng ý → confirm step, `c` Gửi (approve), `x` Thôi (back), `r` Từ chối, `n` a decided
 * row of a morning report that does nothing (change add-payroll-and-morning-report D8).
 */
export const APPROVAL_CALLBACK_PREFIX = 'ap';
export type ApprovalChoice = 'a' | 'c' | 'x' | 'r' | 'n';

const CALLBACK = /^ap:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([acxrn])$/;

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

/** One approval row of a morning report keyboard, as it stands now (D8). */
export interface ReportButtonRow {
  readonly approvalId: string;
  readonly code: string;
  readonly state: 'decide' | 'confirm' | 'approved' | 'rejected' | 'closed';
}

/**
 * The keyboard of a morning report: one row per approval, rebuilt from the send's
 * `approval_ids` and each approval's state, so nothing about the confirm step is stored.
 */
export function reportKeyboard(rows: readonly ReportButtonRow[]): { inline_keyboard: Button[][] } {
  const t = MORNING_REPORT_TEXTS;
  const data = approvalCallbackData;
  return {
    inline_keyboard: rows.map((row): Button[] => {
      const id = row.approvalId;
      switch (row.state) {
        case 'decide':
          return [
            { text: t.approveButton(row.code), callback_data: data(id, 'a') },
            { text: t.rejectButton(row.code), callback_data: data(id, 'r') },
          ];
        case 'confirm':
          return [
            { text: t.sendButton(row.code), callback_data: data(id, 'c') },
            { text: t.backButton, callback_data: data(id, 'x') },
          ];
        case 'approved':
          return [{ text: t.approvedButton(row.code), callback_data: data(id, 'n') }];
        case 'rejected':
          return [{ text: t.rejectedButton(row.code), callback_data: data(id, 'n') }];
        default:
          return [{ text: t.closedButton(row.code), callback_data: data(id, 'n') }];
      }
    }),
  };
}

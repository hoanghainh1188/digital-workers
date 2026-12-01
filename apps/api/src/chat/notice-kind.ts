import type { MessageRole, TaskStatus } from '@dw/db';

/** Colour of a notice in the web chat (design D1, 0.2 #166): red, yellow, or neutral. */
export type NoticeKindView = 'stop' | 'warn' | null;

/**
 * Classifies a notice from what is stored, without reading its text:
 * - a Task that stopped or failed (limits, credit mid-way, runner lost, error) → `stop`;
 * - no Task (intake refused: suspended, offboarded, credit, budget, not assigned, draft…)
 *   or a Task cancelled in the queue → `warn`;
 * - anything else (e.g. "đã gửi riêng" after a Task succeeded) → neutral.
 */
export function noticeKindOf(
  role: MessageRole,
  taskStatus: TaskStatus | null,
  hasTask: boolean,
): NoticeKindView {
  if (role !== 'notice') return null;
  if (!hasTask) return 'warn';
  if (taskStatus === 'stopped' || taskStatus === 'failed') return 'stop';
  if (taskStatus === 'cancelled') return 'warn';
  return null;
}

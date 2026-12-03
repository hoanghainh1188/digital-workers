import { approverText, conditionText } from '@dw/core/approvals';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import {
  type ApprovalDetail,
  type ApprovalGroup,
  type ApprovalStatus,
  type ApprovalVia,
  groupReasons,
  type TimeLeft,
  timeLeft,
} from '@/lib/approvals';

/** Display helpers of the approval inbox; every word comes from i18n (approvals.vi.ts). */

const timeOnly = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const dayMonth = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/** "09:14, 29/11" in Vietnam time. */
export function formatAt(iso: string): string {
  const date = new Date(iso);
  return `${timeOnly.format(date)}, ${dayMonth.format(date)}`;
}

/** "09:14" in Vietnam time. */
export function formatClock(iso: string): string {
  return timeOnly.format(new Date(iso));
}

/** "1 ngày 20 giờ", "5 giờ" or "12 phút". */
export function leftText(left: TimeLeft): string {
  if (left.days > 0) return tf('approvals.time.daysHours', { days: left.days, hours: left.hours });
  if (left.hours > 0) return tf('approvals.time.hours', { hours: left.hours });
  return tf('approvals.time.minutes', { minutes: Math.max(1, left.minutes) });
}

/** The deadline line of a queue item. */
export function whenText(item: {
  readonly status: ApprovalStatus;
  readonly expiresAt: string;
  readonly reminded: boolean;
}): { readonly text: string; readonly warn: boolean } {
  const left = timeLeft(item.expiresAt);
  if (item.status === 'expired' || (item.status === 'pending' && left.expired)) {
    return { text: t('approvals.item.expired'), warn: false };
  }
  if (item.status !== 'pending')
    return { text: t(`approvals.card.state.${item.status}`), warn: false };
  const time = leftText(left);
  return item.reminded
    ? { text: tf('approvals.item.reminded', { time }), warn: true }
    : { text: tf('approvals.item.left', { time }), warn: false };
}

/** "trên Telegram", "trong web chat", "trên web". */
export function viaIn(via: ApprovalVia | null): string {
  return t(`approvals.via.in.${via ?? 'web'}`);
}

export function viaName(via: ApprovalVia | null): string {
  return t(`approvals.via.${via ?? 'web'}`);
}

export function approverName(group: ApprovalGroup): string {
  return approverText(group.approver);
}

/** One line per reason of every group ("Vì sao cần duyệt"). */
export function whyLines(detail: ApprovalDetail): ReadonlyArray<{
  readonly probation: boolean;
  readonly text: string;
  readonly mandatory: boolean;
}> {
  return detail.groups.flatMap((group) =>
    groupReasons(group).map((reason) =>
      reason.kind === 'probation'
        ? {
            probation: true,
            mandatory: false,
            text: tf('approvals.detail.why.probation', { worker: detail.worker.name }),
          }
        : {
            probation: false,
            mandatory: reason.mandatory,
            text: tf('approvals.detail.why.rule', {
              worker: detail.worker.name,
              action: detail.actionLabel,
              condition: conditionText(reason.condition),
              approver: approverText(group.approver),
            }),
          },
    ),
  );
}

export interface TrailEntry {
  readonly key: string;
  readonly at: string;
  readonly text: string;
  readonly strong: boolean;
}

const REMIND_AFTER_MS = 24 * 3_600_000;

/** History of one approval, newest first. */
export function trailOf(detail: ApprovalDetail): TrailEntry[] {
  const entries: TrailEntry[] = [
    {
      key: 'created',
      at: detail.createdAt,
      text: tf('approvals.trail.created', { worker: detail.worker.name }),
      strong: false,
    },
  ];
  if (detail.reminded) {
    entries.push({
      key: 'reminded',
      at: new Date(new Date(detail.createdAt).getTime() + REMIND_AFTER_MS).toISOString(),
      text: t('approvals.trail.reminded'),
      strong: false,
    });
  }
  detail.groups.forEach((group, index) => {
    if (!group.decision || !group.decidedAt) return;
    entries.push({
      key: `group-${index}`,
      at: group.decidedAt,
      text: tf(
        group.decision === 'approved' ? 'approvals.trail.approved' : 'approvals.trail.rejected',
        {
          name: group.decidedBy?.name ?? approverName(group),
          via: viaName(group.via),
        },
      ),
      strong: true,
    });
  });
  const end = endEntry(detail);
  if (end) entries.push(end);
  // Newest first; at equal times the later step (e.g. "đã làm xong") stays on top.
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.at.localeCompare(a.entry.at) || b.index - a.index)
    .map(({ entry }) => entry);
}

const END_TEXT: Partial<Record<ApprovalStatus, MessageKey>> = {
  expired: 'approvals.trail.expired',
  cancelled: 'approvals.trail.cancelled',
  done: 'approvals.trail.done',
  failed: 'approvals.trail.failed',
};

function endEntry(detail: ApprovalDetail): TrailEntry | null {
  const key = END_TEXT[detail.status];
  if (!key) return null;
  const at =
    detail.status === 'expired' ? detail.expiresAt : (detail.decidedAt ?? detail.createdAt);
  return { key: 'end', at, text: t(key), strong: true };
}

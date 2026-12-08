import { queryOptions } from '@tanstack/react-query';
import { ApiError, api } from './api.ts';

/**
 * Data and helpers of the Báo cáo sáng tab (change add-payroll-ui D5, D6). Shapes follow
 * apps/api/src/routes/morning-report.ts. Each person only reads and saves their own settings.
 */

/** 06:00 – 10:00 Vietnam time every 30 minutes; locked to @dw/db's rule by a unit test. */
export const REPORT_FIRST_MINUTE = 6 * 60;
export const REPORT_LAST_MINUTE = 10 * 60;
export const REPORT_STEP_MINUTES = 30;
export const REPORT_DEFAULT_MINUTE = 8 * 60;
export const REPORT_MINUTES: readonly number[] = Array.from(
  { length: (REPORT_LAST_MINUTE - REPORT_FIRST_MINUTE) / REPORT_STEP_MINUTES + 1 },
  (_, index) => REPORT_FIRST_MINUTE + index * REPORT_STEP_MINUTES,
);

export const REPORT_DAYS = ['weekdays', 'mon_sat', 'daily'] as const;
export type ReportDays = (typeof REPORT_DAYS)[number];
export type RecipientRole = 'owner' | 'admin' | 'manager';

export interface ReportSettings {
  readonly enabled: boolean;
  readonly sendMinute: number;
  readonly days: ReportDays;
  readonly telegramWorkerChannelId: string | null;
}

export interface ReportBot {
  readonly workerChannelId: string;
  readonly workerId: string;
  readonly workerName: string;
  readonly botUsername: string;
}

export interface MyReport {
  readonly settings: ReportSettings;
  readonly bots: readonly ReportBot[];
  readonly telegramLinked: boolean;
}

export interface ReportPreview {
  readonly period: { readonly from: string; readonly to: string };
  readonly empty: boolean;
  readonly text: string | null;
  readonly approvals: ReadonlyArray<{ readonly code: string }>;
}

export interface ReportRecipient {
  readonly memberId: string;
  readonly name: string;
  readonly role: RecipientRole;
  readonly departmentId: string | null;
  readonly departmentName: string | null;
  readonly settings: ReportSettings;
  readonly botUsername: string | null;
  readonly telegramLinked: boolean;
}

export type TestDelivery = 'sent_telegram' | 'sent_email' | 'empty' | 'failed';

export const REPORT_KEY = ['morning-report'] as const;

export const myReportQuery = queryOptions({
  queryKey: [...REPORT_KEY, 'me'],
  queryFn: () => api<MyReport>('/api/me/morning-report'),
});

/** Read only on the server; refreshed at most once a minute while the tab is open (D6). */
export const reportPreviewQuery = queryOptions({
  queryKey: [...REPORT_KEY, 'preview'],
  queryFn: () => api<ReportPreview>('/api/me/morning-report/preview'),
  staleTime: 60_000,
});

export const recipientsQuery = queryOptions({
  queryKey: [...REPORT_KEY, 'recipients'],
  queryFn: () => api<{ recipients: ReportRecipient[] }>('/api/morning-report/recipients'),
});

export function saveMyReport(settings: ReportSettings): Promise<MyReport> {
  return api<MyReport>('/api/me/morning-report', { method: 'PUT', body: settings });
}

export function sendTestReport(): Promise<{ delivery: TestDelivery }> {
  return api<{ delivery: TestDelivery }>('/api/me/morning-report/test', {
    method: 'POST',
    body: {},
  });
}

/** 450 → "07:30". */
export function minuteLabel(minute: number): string {
  const hours = String(Math.floor(minute / 60)).padStart(2, '0');
  return `${hours}:${String(minute % 60).padStart(2, '0')}`;
}

export function sameSettings(x: ReportSettings, y: ReportSettings): boolean {
  return (
    x.enabled === y.enabled &&
    x.sendMinute === y.sendMinute &&
    x.days === y.days &&
    x.telegramWorkerChannelId === y.telegramWorkerChannelId
  );
}

export type RecipientChannel =
  | { readonly kind: 'telegram'; readonly botUsername: string }
  | { readonly kind: 'not_linked' }
  | { readonly kind: 'no_bot' };

/** How the report reaches this person (D5): Telegram through a bot, else email and why. */
export function recipientChannel(
  recipient: Pick<ReportRecipient, 'botUsername' | 'telegramLinked'>,
): RecipientChannel {
  if (!recipient.telegramLinked) return { kind: 'not_linked' };
  if (!recipient.botUsername) return { kind: 'no_bot' };
  return { kind: 'telegram', botUsername: recipient.botUsername };
}

/** The picked bot is no longer one the person may choose (400 bot_not_allowed). */
export function isBotNotAllowed(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.details.some((issue) => issue.message === 'bot_not_allowed')
  );
}

/** A failed test send: over 3 an hour (429) or anything else. */
export function testSendFailure(error: unknown): 'limited' | 'failed' {
  return error instanceof ApiError && error.status === 429 ? 'limited' : 'failed';
}

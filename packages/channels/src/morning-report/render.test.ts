import { describe, expect, it } from 'vitest';
import type { MorningReport } from './build.ts';
import { emailReport, TELEGRAM_MAX_LENGTH, telegramReportText } from './render.ts';

/** Task 4.3: the longest possible report still fits one Telegram message. */

const long = (prefix: string) => `${prefix} ${'x'.repeat(60)}`.slice(0, 60);
const URL = 'https://app.dw.test/approvals';

function maxReport(): MorningReport {
  const names = Array.from({ length: 10 }, (_, index) => long(`Nhân viên ${index}`));
  return {
    memberName: long('Chủ'),
    period: {
      reportDate: '2026-12-07',
      firstDay: '2026-12-04',
      lastDay: '2026-12-06',
      start: new Date('2026-12-03T17:00:00Z'),
      end: new Date('2026-12-06T17:00:00Z'),
    },
    companyName: long('Công ty'),
    departmentName: long('Phòng'),
    test: true,
    totals: {
      succeeded: 99_999,
      chargeVnd: 99_999_999,
      chargeMicroVnd: '99999999000000',
      estimatedMinutes: 999_999,
    },
    overheadVnd: 9_999_999,
    workers: names.map((name) => ({ name, succeeded: 9_999, chargeVnd: 9_999_999 })),
    moreWorkers: 990,
    budgetMonth: '12',
    budget: names.map((name) => ({
      name,
      level: 'warning',
      percent: 99,
      spendVnd: 99_999_999,
      budgetVnd: 100_000_000,
    })),
    alerts: names.flatMap((name) =>
      [
        'cost_spike',
        'repeated_failures',
        'connector_denials',
        'connector_volume',
        'stranger_messages',
      ].map((kind) => ({ name, kind, count: 999 })),
    ),
    credit: { state: 'low', balanceVnd: 9_999_999 },
    approvals: Array.from({ length: 5 }, (_, index) => ({
      id: `00000000-0000-4000-8000-00000000000${index}`,
      code: `A${index}B${index}`,
      workerName: names[index] ?? '',
      actionLabel: long('Gửi email báo giá cho khách hàng'),
      summary: 'Nội dung rất dài '.repeat(60),
      expiresAt: new Date('2026-12-07T07:30:00Z'),
    })),
    moreApprovals: 99,
  };
}

describe('telegramReportText', () => {
  it('the longest report fits 4,096 characters and keeps every approval and the link', () => {
    const report = maxReport();
    const text = telegramReportText(report, URL);
    expect(text.length).toBeLessThanOrEqual(TELEGRAM_MAX_LENGTH);
    for (const approval of report.approvals) expect(text).toContain(`#${approval.code}`);
    expect(text).toContain(URL);
    expect(text).toContain('cảnh báo khác');
    expect(text).toContain('(gửi thử)');
    // A summary is cut at 200 characters.
    expect(text).not.toContain('Nội dung rất dài '.repeat(13));
  });

  it('the email of the same report has no summary', () => {
    const mail = emailReport(maxReport(), URL);
    expect(mail.text).not.toContain('Nội dung rất dài');
    expect(mail.html).not.toContain('Nội dung rất dài');
    expect(mail.subject).toContain('(gửi thử)');
  });
});

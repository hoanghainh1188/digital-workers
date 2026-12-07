import { emailButton, emailPage, escapeHtml, type RenderedEmail } from '@dw/mail';
import type { MorningReport } from './build.ts';
import { MORNING_REPORT_TEXTS as T, WORKER_ALERT_LABELS } from './texts.vi.ts';

/**
 * The morning report as a Telegram message (plain text, no parse_mode) and as an email
 * (change add-payroll-and-morning-report D6). The email lists pending approvals as worker ·
 * action · code only. Both stay under Telegram's 4,096 characters by construction.
 */

export const TELEGRAM_MAX_LENGTH = 4096;
/** A pending approval's summary is cut here (D6). */
export const REPORT_SUMMARY_LENGTH = 200;
/** Warning lines shown at most; fewer when the message would pass Telegram's limit. */
export const REPORT_MAX_WARNINGS = 10;

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

const placeOf = (report: MorningReport) => T.place(report.companyName, report.departmentName);

/** The lines both versions share: heading, totals, workers, warnings (at most `maxWarnings`). */
function bodyLines(report: MorningReport, maxWarnings = REPORT_MAX_WARNINGS): string[] {
  const { period } = report;
  const lines = [
    T.title(period.reportDate, placeOf(report), report.test),
    T.period(period.firstDay, period.lastDay),
    T.totals(report.totals.succeeded, report.totals.chargeVnd, report.totals.estimatedMinutes),
  ];
  if (report.overheadVnd !== null) lines.push(T.overhead(report.overheadVnd));
  for (const worker of report.workers) {
    lines.push(T.worker(worker.name, worker.succeeded, worker.chargeVnd));
  }
  if (report.moreWorkers > 0) lines.push(T.moreWorkers(report.moreWorkers));
  const warnings = [
    ...report.budget.map((row) =>
      row.level === 'exhausted'
        ? T.budgetExhausted(row.name, report.budgetMonth, row.budgetVnd)
        : T.budgetWarning(row.name, row.percent, report.budgetMonth, row.spendVnd, row.budgetVnd),
    ),
    ...report.alerts.map((row) =>
      T.workerAlert(row.name, row.count, WORKER_ALERT_LABELS[row.kind] ?? row.kind),
    ),
    ...(report.credit
      ? [
          report.credit.state === 'exhausted'
            ? T.creditExhausted
            : T.creditLow(report.credit.balanceVnd),
        ]
      : []),
  ];
  if (warnings.length > 0) {
    const shown = Math.min(warnings.length, maxWarnings);
    lines.push('', T.alertsHeading, ...warnings.slice(0, shown));
    if (warnings.length > shown) lines.push(T.moreWarnings(warnings.length - shown));
  }
  return lines;
}

const total = (report: MorningReport) => report.approvals.length + report.moreApprovals;

export function telegramReportText(report: MorningReport, url: string): string {
  // Fewer warning lines until it fits: the pending approvals and the link always stay.
  for (let warnings = REPORT_MAX_WARNINGS; warnings > 0; warnings -= 1) {
    const text = telegramLines(report, url, warnings);
    if (text.length <= TELEGRAM_MAX_LENGTH) return text;
  }
  return cut(telegramLines(report, url, 0), TELEGRAM_MAX_LENGTH);
}

function telegramLines(report: MorningReport, url: string, maxWarnings: number): string {
  const lines = bodyLines(report, maxWarnings);
  if (report.approvals.length > 0) {
    lines.push('', T.approvalsHeading(total(report)));
    for (const row of report.approvals) {
      lines.push(
        T.approval(
          row.code,
          row.workerName,
          row.actionLabel,
          cut(row.summary.replace(/\s+/g, ' '), REPORT_SUMMARY_LENGTH),
          row.expiresAt,
        ),
      );
    }
    if (report.moreApprovals > 0) lines.push(T.moreApprovals(report.moreApprovals));
  }
  lines.push('', T.link(url));
  return lines.join('\n');
}

export function emailReport(report: MorningReport, url: string): RenderedEmail {
  const lines = bodyLines(report);
  if (report.approvals.length > 0) {
    lines.push('', T.approvalsHeading(total(report)));
    for (const row of report.approvals) {
      lines.push(T.approvalEmail(row.code, row.workerName, row.actionLabel));
    }
    if (report.moreApprovals > 0) lines.push(T.moreApprovals(report.moreApprovals));
  }
  const subject = T.emailSubject(report.period.reportDate, placeOf(report), report.test);
  const text = [T.emailGreeting(report.memberName), '', ...lines, '', T.link(url)].join('\n');
  const html = emailPage(
    [
      `<p>${escapeHtml(T.emailGreeting(report.memberName))}</p>`,
      ...paragraphs(lines),
      emailButton(escapeHtml(url), T.emailButton),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** Blank lines split paragraphs; the first line of each is bold when it is a heading. */
function paragraphs(lines: readonly string[]): string[] {
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (line === '') blocks.push([]);
    else blocks.at(-1)?.push(line);
  }
  return blocks
    .filter((block) => block.length > 0)
    .map((block) => `<p>${block.map((line) => escapeHtml(line)).join('<br>')}</p>`);
}

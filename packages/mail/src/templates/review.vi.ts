import { button, escapeHtml, page, type RenderedEmail } from './vi.ts';

/**
 * Review and monitor emails (change add-review-and-scanner D13). Only the kind, the worker /
 * skill name, the risk or the numbers and a link: never an excerpt, never skill or chat text.
 * The caller passes the Vietnamese labels from `@dw/core/review`.
 */

function render(input: {
  readonly name: string;
  readonly subject: string;
  readonly lines: readonly string[];
  readonly url: string;
  readonly action: string;
}): RenderedEmail {
  const text = [
    `Chào ${input.name},`,
    '',
    ...input.lines,
    '',
    `${input.action}: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      ...input.lines.map((line) => `<p>${escapeHtml(line)}</p>`),
      button(escapeHtml(input.url), escapeHtml(input.action)),
    ].join('\n'),
  );
  return { subject: input.subject, text, html };
}

export interface ReviewMailInput {
  /** Recipient's name. */
  readonly name: string;
  /** `REVIEW_KIND_TEXTS[kind]`, e.g. "Lên chính thức". */
  readonly kindLabel: string;
  /** The worker's or the skill's name. */
  readonly targetName: string;
  /** `SEVERITY_TEXTS[risk]`. */
  readonly riskLabel: string;
  readonly url: string;
}

/** To Owners / Admins when a manager or member asks for a review. */
export function reviewRequestedTemplate(
  input: ReviewMailInput & { readonly requesterName: string },
): RenderedEmail {
  return render({
    name: input.name,
    subject: `Cần kiểm duyệt: ${input.kindLabel} — ${input.targetName} — Digital Workers`,
    lines: [
      `${input.requesterName} gửi một yêu cầu kiểm duyệt: ${input.kindLabel} — ${input.targetName}.`,
      `Mức rủi ro: ${input.riskLabel}.`,
    ],
    url: input.url,
    action: 'Mở để kiểm duyệt',
  });
}

/** To the requester when someone else approved or rejected the review. */
export function reviewDecidedTemplate(
  input: ReviewMailInput & { readonly approved: boolean; readonly deciderName: string },
): RenderedEmail {
  const outcome = input.approved ? 'đã duyệt' : 'đã từ chối';
  return render({
    name: input.name,
    subject: `Kiểm duyệt ${outcome}: ${input.kindLabel} — ${input.targetName} — Digital Workers`,
    lines: [
      `${input.deciderName} ${outcome} yêu cầu kiểm duyệt của bạn: ${input.kindLabel} — ${input.targetName}.`,
      `Mức rủi ro: ${input.riskLabel}.`,
    ],
    url: input.url,
    action: 'Xem chi tiết',
  });
}

/** To the worker's manager and the active Owners / Admins, once per new alert (D12). */
export function workerAlertTemplate(input: {
  readonly name: string;
  readonly workerName: string;
  /** `ALERT_KIND_TEXTS[kind]`. */
  readonly kindLabel: string;
  /** `alertSentence(kind, metrics)`: numbers only. */
  readonly sentence: string;
  readonly url: string;
}): RenderedEmail {
  return render({
    name: input.name,
    subject: `Cảnh báo ${input.workerName}: ${input.kindLabel} — Digital Workers`,
    lines: [
      `Worker ${input.workerName} có cảnh báo: ${input.kindLabel}.`,
      input.sentence,
      'Worker vẫn đang làm việc. Bạn xem và quyết định có cho tạm nghỉ hay không.',
    ],
    url: input.url,
    action: 'Xem worker',
  });
}

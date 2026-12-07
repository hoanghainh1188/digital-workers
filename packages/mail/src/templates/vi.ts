/** Vietnamese email templates (0.2 #020). Sending code never builds user-facing text itself. */

export type RenderedEmail = {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
};

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

export function verifyEmailTemplate(input: { name: string; url: string }): RenderedEmail {
  const subject = 'Xác minh email của bạn — Digital Workers';
  const text = [
    `Chào ${input.name},`,
    '',
    'Bấm vào link dưới đây để xác minh email cho tài khoản Digital Workers của bạn:',
    input.url,
    '',
    'Link dùng được một lần và hết hạn sau 24 giờ. Nếu bạn không đăng ký, hãy bỏ qua email này.',
  ].join('\n');
  const name = escapeHtml(input.name);
  const url = escapeHtml(input.url);
  const html = `<!doctype html>
<html lang="vi"><body style="font-family:'Be Vietnam Pro',Arial,sans-serif;color:#1f2937;line-height:1.6">
<p>Chào ${name},</p>
<p>Bấm vào nút dưới đây để xác minh email cho tài khoản Digital Workers của bạn:</p>
<p><a href="${url}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Xác minh email</a></p>
<p style="font-size:13px;color:#6b7280">Hoặc mở link: ${url}<br>Link dùng được một lần và hết hạn sau 24 giờ. Nếu bạn không đăng ký, hãy bỏ qua email này.</p>
</body></html>`;
  return { subject, text, html };
}

export function button(url: string, label: string): string {
  return `<p><a href="${url}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">${label}</a></p>`;
}

export function page(body: string): string {
  return `<!doctype html>
<html lang="vi"><body style="font-family:'Be Vietnam Pro',Arial,sans-serif;color:#1f2937;line-height:1.6">
${body}
</body></html>`;
}

const ROLE_NAMES: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Trưởng phòng',
  member: 'Nhân viên',
};

/** Invitation to join a company (spec invitations). The link carries the token after `#`. */
export function inviteTemplate(input: {
  companyName: string;
  inviterName: string;
  role: string;
  departmentName: string | null;
  url: string;
}): RenderedEmail {
  const roleName = ROLE_NAMES[input.role] ?? input.role;
  const where = input.departmentName ? `${roleName} — phòng ${input.departmentName}` : roleName;
  const subject = `${input.inviterName} mời bạn tham gia ${input.companyName} — Digital Workers`;
  const text = [
    'Chào bạn,',
    '',
    `${input.inviterName} mời bạn tham gia ${input.companyName} trên Digital Workers với vai trò ${where}.`,
    'Mở link dưới đây để nhận lời mời:',
    input.url,
    '',
    'Lời mời dùng được trong 7 ngày. Nếu bạn không biết người mời, hãy bỏ qua email này.',
  ].join('\n');
  const html = page(`<p>Chào bạn,</p>
<p><b>${escapeHtml(input.inviterName)}</b> mời bạn tham gia <b>${escapeHtml(input.companyName)}</b> trên Digital Workers với vai trò ${escapeHtml(where)}.</p>
${button(escapeHtml(input.url), 'Nhận lời mời')}
<p style="font-size:13px;color:#6b7280">Hoặc mở link: ${escapeHtml(input.url)}<br>Lời mời dùng được trong 7 ngày. Nếu bạn không biết người mời, hãy bỏ qua email này.</p>`);
  return { subject, text, html };
}

/** Password reset link (spec authentication: "Quên mật khẩu"). */
export function resetPasswordTemplate(input: { name: string; url: string }): RenderedEmail {
  const subject = 'Đặt lại mật khẩu — Digital Workers';
  const text = [
    `Chào ${input.name},`,
    '',
    'Bấm vào link dưới đây để đặt mật khẩu mới cho tài khoản Digital Workers của bạn:',
    input.url,
    '',
    'Link dùng được một lần và hết hạn sau 1 giờ. Đặt lại xong, mọi phiên đăng nhập cũ sẽ bị đăng xuất.',
    'Nếu bạn không yêu cầu, hãy bỏ qua email này: mật khẩu hiện tại vẫn giữ nguyên.',
  ].join('\n');
  const html = page(`<p>Chào ${escapeHtml(input.name)},</p>
<p>Bấm vào nút dưới đây để đặt mật khẩu mới cho tài khoản Digital Workers của bạn:</p>
${button(escapeHtml(input.url), 'Đặt lại mật khẩu')}
<p style="font-size:13px;color:#6b7280">Hoặc mở link: ${escapeHtml(input.url)}<br>Link dùng được một lần và hết hạn sau 1 giờ. Đặt lại xong, mọi phiên đăng nhập cũ sẽ bị đăng xuất.<br>Nếu bạn không yêu cầu, hãy bỏ qua email này: mật khẩu hiện tại vẫn giữ nguyên.</p>`);
  return { subject, text, html };
}

const VND = new Intl.NumberFormat('vi-VN');

/** 1284500 → "1.284.500đ". */
export function formatVnd(amount: number): string {
  return `${VND.format(amount)}đ`;
}

/** "Credit sắp hết" to Owners (spec credit-ledger, 0.2 #071). */
export function lowCreditTemplate(input: {
  name: string;
  companyName: string;
  balanceVnd: number;
  thresholdVnd: number;
  url: string;
}): RenderedEmail {
  const subject = `Credit của ${input.companyName} sắp hết — Digital Workers`;
  const balance = formatVnd(input.balanceVnd);
  const threshold = formatVnd(input.thresholdVnd);
  const text = [
    `Chào ${input.name},`,
    '',
    `Số dư credit của ${input.companyName} còn ${balance}, dưới mức báo ${threshold} (20% lần cộng gần nhất).`,
    'Khi hết credit, nhân viên số sẽ dừng ở bước tiếp theo cho tới khi được cộng thêm.',
    '',
    `Xem số dư: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>Số dư credit của <strong>${escapeHtml(input.companyName)}</strong> còn <strong>${balance}</strong>, dưới mức báo ${threshold} (20% lần cộng gần nhất).</p>`,
      '<p>Khi hết credit, nhân viên số sẽ dừng ở bước tiếp theo cho tới khi được cộng thêm.</p>',
      button(escapeHtml(input.url), 'Xem số dư'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** "Công ty đã hết credit" to Owners, Admins and Trưởng phòng (0.2 #101). */
export function exhaustedCreditTemplate(input: {
  name: string;
  companyName: string;
  url: string;
}): RenderedEmail {
  const subject = `${input.companyName} đã hết credit — Digital Workers`;
  const text = [
    `Chào ${input.name},`,
    '',
    `${input.companyName} đã hết credit. Nhân viên số không gọi được mô hình AI nữa: việc đang làm dở dừng ở bước tiếp theo.`,
    'Owner của công ty liên hệ Digital Workers để được cộng thêm credit.',
    '',
    `Xem chi tiết: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p><strong>${escapeHtml(input.companyName)}</strong> đã hết credit. Nhân viên số không gọi được mô hình AI nữa: việc đang làm dở dừng ở bước tiếp theo.</p>`,
      '<p>Owner của công ty liên hệ Digital Workers để được cộng thêm credit.</p>',
      button(escapeHtml(input.url), 'Xem chi tiết'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** "Nhân viên số hết ngân sách tháng" to the worker's manager, once a month (0.2 #129). */
export function workerBudgetExhaustedTemplate(input: {
  name: string;
  workerName: string;
  budgetVnd: number;
  url: string;
}): RenderedEmail {
  const subject = `${input.workerName} đã dùng hết ngân sách tháng này — Digital Workers`;
  const budget = formatVnd(input.budgetVnd);
  const text = [
    `Chào ${input.name},`,
    '',
    `${input.workerName} đã dùng hết ngân sách tháng này (${budget}). Nhân viên số không nhận việc mới cho tới tháng sau, hoặc tới khi ngân sách được tăng.`,
    'Người giao việc đã được báo bằng một câu trả lời cố định, không tốn credit.',
    '',
    `Xem hồ sơ nhân viên số: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p><strong>${escapeHtml(input.workerName)}</strong> đã dùng hết ngân sách tháng này (<strong>${budget}</strong>). Nhân viên số không nhận việc mới cho tới tháng sau, hoặc tới khi ngân sách được tăng.</p>`,
      '<p>Người giao việc đã được báo bằng một câu trả lời cố định, không tốn credit.</p>',
      button(escapeHtml(input.url), 'Xem hồ sơ'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/**
 * "Nhân viên số đã dùng 80% ngân sách tháng" to the worker's manager, once a month
 * (change add-payroll-and-morning-report D4). Only name, spend, budget, % and the link:
 * never what the worker was asked or answered.
 */
export function workerBudgetWarningTemplate(input: {
  name: string;
  workerName: string;
  spendVnd: number;
  budgetVnd: number;
  percent: number;
  url: string;
}): RenderedEmail {
  const subject = `${input.workerName} đã dùng ${input.percent}% ngân sách tháng này — Digital Workers`;
  const spend = formatVnd(input.spendVnd);
  const budget = formatVnd(input.budgetVnd);
  const text = [
    `Chào ${input.name},`,
    '',
    `${input.workerName} đã dùng ${spend} trên ngân sách ${budget} tháng này (${input.percent}%). Khi dùng hết, nhân viên số sẽ không nhận việc mới cho tới tháng sau, hoặc tới khi ngân sách được tăng.`,
    '',
    `Xem hồ sơ nhân viên số: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p><strong>${escapeHtml(input.workerName)}</strong> đã dùng <strong>${spend}</strong> trên ngân sách <strong>${budget}</strong> tháng này (<strong>${input.percent}%</strong>). Khi dùng hết, nhân viên số sẽ không nhận việc mới cho tới tháng sau, hoặc tới khi ngân sách được tăng.</p>`,
      button(escapeHtml(input.url), 'Xem hồ sơ'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** Groups a worker's bot was added to that need Owner / Admin (add-channel-telegram, #157). */
export function chatGroupsPendingTemplate(input: {
  name: string;
  groups: ReadonlyArray<{ workerName: string; title: string }>;
  url: string;
}): RenderedEmail {
  const subject = `${input.groups.length} nhóm chat chờ đăng ký — Digital Workers`;
  const lines = input.groups.map((group) => `- ${group.title} (bot của ${group.workerName})`);
  const text = [
    `Chào ${input.name},`,
    '',
    'Bot của nhân viên số vừa được thêm vào các nhóm chưa đăng ký. Nhân viên số sẽ không xử lý tin trong các nhóm này cho tới khi bạn đăng ký:',
    ...lines,
    '',
    'Nếu không biết nhóm nào, hãy từ chối: bot sẽ rời nhóm. Nhóm chờ quá 7 ngày bot tự rời.',
    '',
    `Xem và đăng ký nhóm: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      '<p>Bot của nhân viên số vừa được thêm vào các nhóm chưa đăng ký. Nhân viên số sẽ không xử lý tin trong các nhóm này cho tới khi bạn đăng ký:</p>',
      `<ul>${input.groups
        .map(
          (group) =>
            `<li><strong>${escapeHtml(group.title)}</strong> (bot của ${escapeHtml(group.workerName)})</li>`,
        )
        .join('')}</ul>`,
      '<p>Nếu không biết nhóm nào, hãy từ chối: bot sẽ rời nhóm. Nhóm chờ quá 7 ngày bot tự rời.</p>',
      button(escapeHtml(input.url), 'Xem nhóm'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/**
 * A bot's token stopped working (spec channel-telegram "Token bị thu hồi", channel-zalo
 * "Token Zalo bị thu hồi").
 */
export function botTokenRevokedTemplate(input: {
  name: string;
  workerName: string;
  url: string;
  channel?: 'telegram' | 'zalo';
}): RenderedEmail {
  const app = input.channel === 'zalo' ? 'Zalo' : 'Telegram';
  const hint =
    input.channel === 'zalo'
      ? 'có thể bot đã bị xoá hoặc token đã bị đặt lại trong Zalo Bot Creator'
      : 'có thể token đã bị đổi trong BotFather';
  const subject = `Bot ${app} của ${input.workerName} ngừng hoạt động — Digital Workers`;
  const lead = (worker: string) =>
    `${app} báo token bot của ${worker} không còn hợp lệ (${hint}). Nhân viên số không gửi được tin trên ${app} cho tới khi bạn gắn lại bot.`;
  const text = [
    `Chào ${input.name},`,
    '',
    lead(input.workerName),
    '',
    `Xem kênh chat của nhân viên số: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${lead(`<strong>${escapeHtml(input.workerName)}</strong>`)}</p>`,
      button(escapeHtml(input.url), 'Xem kênh chat'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** Zalo refused a send with 429: the bot's messages for the month are used up (D10). */
export function zaloQuotaExhaustedTemplate(input: {
  name: string;
  workerName: string;
  url: string;
}): RenderedEmail {
  const subject = `Bot Zalo của ${input.workerName} đã hết lượt gửi tin tháng này — Digital Workers`;
  const lead = (worker: string) =>
    `Zalo báo bot của ${worker} đã hết lượt gửi tin của tháng này. Câu trả lời của nhân viên số trên Zalo sẽ không tới được người nhận cho tới đầu tháng sau; bot vẫn đang gắn, không cần gắn lại.`;
  const tail = 'Trong thời gian này, hãy giao việc cho nhân viên số qua web chat.';
  const text = [
    `Chào ${input.name},`,
    '',
    lead(input.workerName),
    tail,
    '',
    `Xem kênh chat của nhân viên số: ${input.url}`,
  ].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${lead(`<strong>${escapeHtml(input.workerName)}</strong>`)}</p>`,
      `<p>${tail}</p>`,
      button(escapeHtml(input.url), 'Xem kênh chat'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/**
 * An approval waits for the recipient (change add-approval-inbox D8, spec approval-inbox
 * "Báo người duyệt"): worker, kind of action, code and link only — never the action's content,
 * since an email may be forwarded.
 */
export function approvalRequestTemplate(input: {
  workerName: string;
  actionLabel: string;
  code: string;
  url: string;
  reminder: boolean;
}): RenderedEmail {
  const subject = input.reminder
    ? `Nhắc: việc ${input.code} của ${input.workerName} đã chờ hơn 24 giờ`
    : `Cần duyệt việc ${input.code} của ${input.workerName}`;
  const lead = `${input.workerName} định ${input.actionLabel} và đang chờ bạn duyệt (mã việc ${input.code}).`;
  const tail = 'Quá 72 giờ không ai duyệt thì việc tự hủy.';
  const text = [lead, '', 'Xem và duyệt tại:', input.url, '', tail].join('\n');
  const html = page(
    `<p>${escapeHtml(lead)}</p>${button(escapeHtml(input.url), 'Mở hộp duyệt việc')}<p style="font-size:13px;color:#6b7280">${escapeHtml(tail)}</p>`,
  );
  return { subject, text, html };
}

/** An approval expired after 72 hours (spec approvals "Huỷ sau 72 giờ"): no content either. */
export function approvalExpiredTemplate(input: {
  workerName: string;
  actionLabel: string;
  code: string;
  url: string;
}): RenderedEmail {
  const subject = `Việc ${input.code} của ${input.workerName} đã hủy vì quá 72 giờ`;
  const lead = `Quá 72 giờ không ai duyệt, việc ${input.code} (${input.workerName} định ${input.actionLabel}) đã hủy.`;
  const text = [lead, '', 'Xem lại tại:', input.url].join('\n');
  const html = page(
    `<p>${escapeHtml(lead)}</p>${button(escapeHtml(input.url), 'Mở hộp duyệt việc')}`,
  );
  return { subject, text, html };
}

/** A scheduled run failed (change add-schedules D6): to the worker's manager, no content. */
export function scheduleFailedTemplate(input: {
  name: string;
  workerName: string;
  sentence: string;
  due: string;
  cause: string;
  url: string;
}): RenderedEmail {
  const subject = `Lịch của ${input.workerName} chạy không thành — Digital Workers`;
  const lead = `Lịch "${input.sentence}" của ${input.workerName} chạy không thành (lần ${input.due}): ${input.cause}.`;
  const text = [`Chào ${input.name},`, '', lead, '', `Xem tab Lịch: ${input.url}`].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${escapeHtml(lead)}</p>`,
      button(escapeHtml(input.url), 'Xem tab Lịch'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** A schedule was turned off by the system (change add-schedules D7). */
export function scheduleDisabledTemplate(input: {
  name: string;
  workerName: string;
  sentence: string;
  cause: 'failures' | 'owner_no_access';
  url: string;
}): RenderedEmail {
  const subject = `Đã tắt lịch của ${input.workerName} — Digital Workers`;
  const lead =
    input.cause === 'failures'
      ? `Đã tắt lịch "${input.sentence}" của ${input.workerName} sau 3 lần lỗi liền. Sửa lịch rồi bật lại khi đã khắc phục.`
      : `Đã tắt lịch "${input.sentence}" của ${input.workerName} — người đặt lịch không còn quyền, hãy đặt lại.`;
  const text = [`Chào ${input.name},`, '', lead, '', `Xem tab Lịch: ${input.url}`].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${escapeHtml(lead)}</p>`,
      button(escapeHtml(input.url), 'Xem tab Lịch'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/** A worker's probation has ended (0.2 #114, change add-schedules D12). */
export function probationEndedTemplate(input: {
  name: string;
  workerName: string;
  /** "04/12/2026" */
  endsOn: string;
  url: string;
}): RenderedEmail {
  const subject = `${input.workerName} đã hết hạn thử việc — Digital Workers`;
  const lead = `Thời gian thử việc của ${input.workerName} đã hết ngày ${input.endsOn}. Hãy cho nhân viên số làm Chính thức, gia hạn thử việc hoặc cho nghỉ việc.`;
  const text = [`Chào ${input.name},`, '', lead, '', `Mở hồ sơ: ${input.url}`].join('\n');
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${escapeHtml(lead)}</p>`,
      button(escapeHtml(input.url), 'Mở hồ sơ nhân viên số'),
    ].join('\n'),
  );
  return { subject, text, html };
}

/**
 * A worker's Task stopped for lack of a data grant (change add-connector-google-sheets D8): to
 * the worker's manager. Never the file name nor any value — only who, what kind, which level.
 */
export function permissionDeniedTemplate(input: {
  name: string;
  /** The sentence of `GRANT_NOTICE.denied`. */
  lead: string;
  workerName: string;
  url: string;
}): RenderedEmail {
  const subject = `${input.workerName} bị chặn vì thiếu quyền dữ liệu — Digital Workers`;
  const text = [`Chào ${input.name},`, '', input.lead, '', `Xem quyền dữ liệu: ${input.url}`].join(
    '\n',
  );
  const html = page(
    [
      `<p>Chào ${escapeHtml(input.name)},</p>`,
      `<p>${escapeHtml(input.lead)}</p>`,
      button(escapeHtml(input.url), 'Xem quyền dữ liệu'),
    ].join('\n'),
  );
  return { subject, text, html };
}

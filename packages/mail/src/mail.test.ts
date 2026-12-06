import { describe, expect, it } from 'vitest';
import { createMemoryMailer } from './mailer.ts';
import {
  approvalRequestTemplate,
  botTokenRevokedTemplate,
  inviteTemplate,
  permissionDeniedTemplate,
  probationEndedTemplate,
  resetPasswordTemplate,
  scheduleDisabledTemplate,
  scheduleFailedTemplate,
  verifyEmailTemplate,
  zaloQuotaExhaustedTemplate,
} from './templates/vi.ts';

describe('verifyEmailTemplate', () => {
  const email = verifyEmailTemplate({
    name: 'An <script>',
    url: 'https://app.example.vn/verify-email?token=abc&x=1',
  });

  it('is Vietnamese and carries the link in text and html', () => {
    expect(email.subject).toContain('Xác minh email');
    expect(email.text).toContain('https://app.example.vn/verify-email?token=abc&x=1');
    expect(email.html).toContain('href="https://app.example.vn/verify-email?token=abc&amp;x=1"');
  });

  it('escapes the user name in html', () => {
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('An &lt;script&gt;');
  });
});

describe('createMemoryMailer', () => {
  it('records sent emails with the sender', async () => {
    const { mailer, sent } = createMemoryMailer('noreply@dw.test');
    await mailer.send({ to: 'an@example.com', subject: 's', text: 't', html: '<p>t</p>' });
    expect(sent).toEqual([
      { from: 'noreply@dw.test', to: 'an@example.com', subject: 's', text: 't', html: '<p>t</p>' },
    ]);
  });
});

describe('inviteTemplate', () => {
  const email = inviteTemplate({
    companyName: 'Gốm <An> Phú',
    inviterName: 'Trần "Đức"',
    role: 'manager',
    departmentName: 'Kinh doanh & Bán lẻ',
    url: 'https://app.example.vn/invite#token=abc&x',
  });

  it('names the company, inviter, role and department and carries the link', () => {
    expect(email.subject).toContain('Gốm <An> Phú');
    expect(email.text).toContain('Trưởng phòng — phòng Kinh doanh & Bán lẻ');
    expect(email.text).toContain('https://app.example.vn/invite#token=abc&x');
    expect(email.html).toContain('href="https://app.example.vn/invite#token=abc&amp;x"');
  });

  it('escapes every user-supplied value in html', () => {
    expect(email.html).not.toMatch(/<An>|"Đức"|& Bán/);
    expect(email.html).toContain('Gốm &lt;An&gt; Phú');
    expect(email.html).toContain('Trần &quot;Đức&quot;');
  });
});

describe('resetPasswordTemplate', () => {
  const email = resetPasswordTemplate({ name: 'An <b>', url: 'https://app.example.vn/r?t=1&y=2' });

  it('carries the link and says it lasts 1 hour', () => {
    expect(email.subject).toContain('Đặt lại mật khẩu');
    expect(email.text).toContain('https://app.example.vn/r?t=1&y=2');
    expect(email.text).toContain('1 giờ');
    expect(email.html).toContain('href="https://app.example.vn/r?t=1&amp;y=2"');
  });

  it('escapes the name', () => {
    expect(email.html).toContain('An &lt;b&gt;');
  });
});

describe('approvalRequestTemplate (add-approval-inbox 5.3)', () => {
  const input = {
    workerName: 'An',
    actionLabel: 'gửi tin thử ra ngoài',
    code: 'K7Q2',
    url: 'https://app.example.vn/approvals/0d2f',
    reminder: false,
  };

  it('has the worker, the kind of action, the code and the link', () => {
    const email = approvalRequestTemplate(input);
    expect(email.subject).toBe('Cần duyệt việc K7Q2 của An');
    for (const part of ['An', 'gửi tin thử ra ngoài', 'K7Q2', input.url]) {
      expect(email.text).toContain(part);
      expect(email.html).toContain(part);
    }
    expect(approvalRequestTemplate({ ...input, reminder: true }).subject).toContain('Nhắc');
  });

  it('takes no parameter of the action, so none can be in it', () => {
    expect(Object.keys(input).sort()).toEqual([
      'actionLabel',
      'code',
      'reminder',
      'url',
      'workerName',
    ]);
    const email = approvalRequestTemplate(input);
    expect(email.text).not.toContain('@gmail.com');
  });
});

describe('schedule and probation templates (change add-schedules 4.4)', () => {
  const url = 'https://app.example.vn/workers/w1?tab=schedules';
  const failed = scheduleFailedTemplate({
    name: 'Chị Lan',
    workerName: 'An <bot>',
    sentence: 'Thứ 2 – Thứ 6 lúc 08:00',
    due: 'Thứ 6, 04/12 lúc 08:00',
    cause: 'việc bị lỗi',
    url,
  });
  const disabled = scheduleDisabledTemplate({
    name: 'Chị Lan',
    workerName: 'An',
    sentence: 'Hằng ngày lúc 17:00',
    cause: 'owner_no_access',
    url,
  });
  const probation = probationEndedTemplate({
    name: 'Chị Lan',
    workerName: 'An',
    endsOn: '01/12/2026',
    url: 'https://app.example.vn/workers/w1',
  });

  it('carry the link to the schedules tab or profile, in text and html', () => {
    for (const email of [failed, disabled]) {
      expect(email.text).toContain(url);
      expect(email.html).toContain('href="https://app.example.vn/workers/w1?tab=schedules"');
    }
    expect(probation.text).toContain('https://app.example.vn/workers/w1');
    expect(probation.text).toContain('01/12/2026');
  });

  it('take no instruction: only the worker, the schedule sentence and the cause', () => {
    // The inputs have no instruction field at all, so no content can leak (design D6).
    expect(failed.text).toContain('Thứ 2 – Thứ 6 lúc 08:00');
    expect(failed.text).toContain('việc bị lỗi');
    expect(disabled.text).toContain('hãy đặt lại');
    expect(failed.html).toContain('An &lt;bot&gt;');
    expect(failed.html).not.toContain('<bot>');
  });

  it('say why the schedule was turned off', () => {
    const afterFailures = scheduleDisabledTemplate({
      name: 'Lan',
      workerName: 'An',
      sentence: 'Hằng ngày lúc 17:00',
      cause: 'failures',
      url,
    });
    expect(afterFailures.text).toContain('3 lần lỗi liền');
    expect(afterFailures.subject).toContain('Đã tắt lịch');
  });
});

describe('permissionDeniedTemplate (change add-connector-google-sheets 6.1)', () => {
  it('names the worker and level, links the grants tab, never a file or value', () => {
    const email = permissionDeniedTemplate({
      name: 'Lan',
      workerName: 'Mai',
      lead: 'Mai vừa định ghi dữ liệu Google Sheets mà không có quyền nên việc đã dừng.',
      url: 'https://app.example.vn/workers/w1?tab=grants',
    });
    expect(email.subject).toContain('Mai');
    for (const part of [email.text, email.html]) {
      expect(part).toContain('?tab=grants');
      expect(part).toContain('không có quyền');
      expect(part).not.toContain('Đơn hàng');
    }
  });
});

describe('Zalo bot e-mails (change add-channel-zalo-dm D10)', () => {
  const input = { name: 'Lan', workerName: 'Minh <b>', url: 'https://app.example.vn/workers/w1' };

  it('the revoked-token e-mail names Zalo, and Telegram stays the default', () => {
    const zalo = botTokenRevokedTemplate({ ...input, channel: 'zalo' });
    expect(zalo.subject).toBe('Bot Zalo của Minh <b> ngừng hoạt động — Digital Workers');
    expect(zalo.text).toContain('Zalo Bot Creator');
    expect(zalo.html).toContain('Minh &lt;b&gt;');
    expect(botTokenRevokedTemplate(input).subject).toContain('Bot Telegram');
  });

  it('the quota e-mail says the bot stays connected until next month', () => {
    const email = zaloQuotaExhaustedTemplate(input);
    expect(email.subject).toBe(
      'Bot Zalo của Minh <b> đã hết lượt gửi tin tháng này — Digital Workers',
    );
    expect(email.text).toContain('không cần gắn lại');
    expect(email.text).toContain(input.url);
    expect(email.html).not.toContain('<b>');
  });
});

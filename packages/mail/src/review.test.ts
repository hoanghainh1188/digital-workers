import { describe, expect, it } from 'vitest';
import {
  reviewDecidedTemplate,
  reviewRequestedTemplate,
  workerAlertTemplate,
} from './templates/review.vi.ts';

const base = {
  name: 'Chị <Lan>',
  kindLabel: 'Lên chính thức',
  targetName: 'Trợ lý "Bán hàng"',
  riskLabel: 'Cao',
  url: 'https://app.example.vn/workers/w1',
};

describe('review emails (D13)', () => {
  it('reviewRequested names the kind, target, risk and requester, with the link', () => {
    const mail = reviewRequestedTemplate({ ...base, requesterName: 'Anh Nam' });
    expect(mail.subject).toBe(
      'Cần kiểm duyệt: Lên chính thức — Trợ lý "Bán hàng" — Digital Workers',
    );
    expect(mail.text).toContain('Anh Nam gửi một yêu cầu kiểm duyệt');
    expect(mail.text).toContain('Mức rủi ro: Cao.');
    expect(mail.text).toContain(base.url);
    expect(mail.html).toContain('Chị &lt;Lan&gt;');
    expect(mail.html).toContain('Trợ lý &quot;Bán hàng&quot;');
    expect(mail.html).not.toContain('<Lan>');
  });

  it('reviewDecided says approved or rejected', () => {
    const ok = reviewDecidedTemplate({ ...base, approved: true, deciderName: 'Owner' });
    const no = reviewDecidedTemplate({ ...base, approved: false, deciderName: 'Owner' });
    expect(ok.text).toContain('Owner đã duyệt yêu cầu kiểm duyệt của bạn');
    expect(no.subject).toContain('đã từ chối');
  });

  it('workerAlert carries the numbers sentence and says the worker keeps working', () => {
    const mail = workerAlertTemplate({
      name: 'Lan',
      workerName: 'Trợ lý',
      kindLabel: 'Lỗi lặp lại',
      sentence: '5 việc kết thúc Lỗi hoặc Dừng trong 60 phút (lỗi).',
      url: base.url,
    });
    expect(mail.subject).toBe('Cảnh báo Trợ lý: Lỗi lặp lại — Digital Workers');
    expect(mail.text).toContain('5 việc kết thúc Lỗi hoặc Dừng trong 60 phút (lỗi).');
    expect(mail.text).toContain('Worker vẫn đang làm việc');
    expect(mail.html).toContain(base.url);
  });
});

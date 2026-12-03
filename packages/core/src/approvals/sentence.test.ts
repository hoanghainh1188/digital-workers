import { describe, expect, it } from 'vitest';
import { demoSend } from './actions.ts';
import { APPROVAL_TEXTS, formatDeadline, TELEGRAM_APPROVAL_TEXTS } from './notices.vi.ts';
import { approversPhrase, approverText, ruleSentence } from './sentence.ts';

describe('approval sentences (add-approval-inbox 3.6)', () => {
  it('reads each rule as one Vietnamese sentence (#174)', () => {
    expect(
      ruleSentence(
        'An',
        demoSend,
        { kind: 'external_recipient' },
        { kind: 'manager' },
        {
          manager: 'Nguyễn Thị Lan',
        },
      ),
    ).toMatchInlineSnapshot(
      `"Khi An gửi tin thử ra ngoài cho người ngoài công ty thì cần người quản lý (Nguyễn Thị Lan) duyệt."`,
    );
    expect(
      ruleSentence(
        'An',
        demoSend,
        { kind: 'amount_gt', gtVnd: 50_000_000 },
        { kind: 'owner_admin' },
      ),
    ).toMatchInlineSnapshot(
      `"Khi An gửi tin thử ra ngoài với số tiền lớn hơn 50.000.000đ thì cần Owner hoặc Admin duyệt."`,
    );
    expect(
      ruleSentence('An', demoSend, { kind: 'always' }, { kind: 'department_head' }),
    ).toMatchInlineSnapshot(
      `"Khi An gửi tin thử ra ngoài (luôn luôn) thì cần trưởng phòng duyệt."`,
    );
  });

  it('names approvers and builds the notices', () => {
    expect(
      approversPhrase([
        approverText({ kind: 'member', memberId: 'm' }, { members: { m: 'Nguyễn Thị Lan' } }),
        approverText({ kind: 'owner_admin' }),
      ]),
    ).toBe('Nguyễn Thị Lan và Owner hoặc Admin');
    expect(APPROVAL_TEXTS.waiting('Nguyễn Thị Lan', 'An')).toMatchInlineSnapshot(
      `"Việc này cần Nguyễn Thị Lan duyệt. An làm tiếp khi được duyệt."`,
    );
    expect(APPROVAL_TEXTS.rejected('Nguyễn Thị Lan', 'Đã gọi điện rồi')).toMatchInlineSnapshot(
      `"Nguyễn Thị Lan từ chối: "Đã gọi điện rồi"."`,
    );
    expect(APPROVAL_TEXTS.rejected('Nguyễn Thị Lan', null)).toBe('Nguyễn Thị Lan từ chối.');
    expect(APPROVAL_TEXTS.expired).toBe('Quá 72 giờ không ai duyệt, việc đã hủy.');
    expect(TELEGRAM_APPROVAL_TEXTS.decided.approved('K7Q2')).toBe('Đã đồng ý · K7Q2');
  });

  it('shows deadlines in Vietnam time', () => {
    expect(formatDeadline(new Date('2026-12-01T09:02:00Z'))).toBe('16:02, 01/12');
  });
});

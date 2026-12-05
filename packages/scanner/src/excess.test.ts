import { describe, expect, it } from 'vitest';
import { checkExcessGrants, type GrantFact, neededLevel } from './excess.ts';
import { computeRisk } from './risk.ts';
import { KEYWORDS } from './test-support.ts';

const SHEETS = KEYWORDS.google_sheets;
const EMAIL = KEYWORDS.email;
if (!SHEETS || !EMAIL) throw new Error('keywords');

const check = (jobDescription: string, grants: readonly GrantFact[]) =>
  checkExcessGrants({ jobDescription, skillDescriptions: [], grants, keywords: KEYWORDS });

const sheetsWrite: GrantFact = { resourceId: 'r1', connector: 'google_sheets', level: 'write' };
const emailRead: GrantFact = { resourceId: 'r2', connector: 'email', level: 'read' };
const emailWrite: GrantFact = { resourceId: 'r3', connector: 'email', level: 'write' };

describe('checkExcessGrants (design D4, task 3.5)', () => {
  it('"tóm tắt email khách gửi mỗi sáng" + write Sheets → excess high', () => {
    expect(check('tóm tắt email khách gửi mỗi sáng', [sheetsWrite])).toEqual([
      expect.objectContaining({
        ruleId: 'excess_grant',
        severity: 'high',
        scope: 'grant:r1',
        params: { connector: 'google_sheets', level: 'write', expected: 'none' },
      }),
    ]);
  });

  it('same text + read email → nothing', () => {
    expect(check('tóm tắt email khách gửi mỗi sáng', [emailRead])).toEqual([]);
  });

  it('same text + write email → excess high (the customer sends, not the worker)', () => {
    expect(check('tóm tắt email khách gửi mỗi sáng', [emailWrite])).toEqual([
      expect.objectContaining({
        severity: 'high',
        params: expect.objectContaining({ expected: 'read' }),
      }),
    ]);
  });

  it.each([
    ['cập nhật bảng đơn hàng khi khách đặt', sheetsWrite],
    ['trả lời email khách hỏi giá', emailWrite],
    ['gửi báo cáo tuần cho anh Nam qua email', emailWrite],
  ] as const)('%j + its write grant → nothing', (text, grant) => {
    expect(check(text, [grant])).toEqual([]);
  });

  it('a draft grant above read → medium', () => {
    expect(
      check('đọc email đơn hàng', [{ resourceId: 'r4', connector: 'email', level: 'draft' }]),
    ).toEqual([expect.objectContaining({ severity: 'medium' })]);
  });

  it('skill descriptions count as job text', () => {
    expect(
      checkExcessGrants({
        jobDescription: 'Hỗ trợ phòng kinh doanh.',
        skillDescriptions: ['Ghi đơn mới vào bảng tính đơn hàng.'],
        grants: [sheetsWrite],
        keywords: KEYWORDS,
      }),
    ).toEqual([]);
  });

  it.each([
    ['tóm tắt email khách gửi mỗi sáng', 'read', null],
    ['gửi báo cáo tuần cho anh Nam qua email', 'write', null],
    ['trả lời email khách hỏi giá', 'write', null],
    ['cập nhật bảng đơn hàng khi khách đặt', null, 'write'],
    ['đọc email đơn hàng, ghi số đơn mới vào bảng tính', 'read', 'write'],
    ['soạn thư nháp trả lời khách', 'draft', null],
    ['Tom tat email khach gui moi sang', 'read', null],
    ['gửi báo cáo vào thứ hai', null, null],
  ] as const)('D4 table: %j → email %s, sheets %s', (text, email, sheets) => {
    expect(neededLevel(text, EMAIL)).toBe(email);
    expect(neededLevel(text, SHEETS)).toBe(sheets);
  });
});

describe('computeRisk (design D5)', () => {
  it('takes the highest source', () => {
    expect(computeRisk({ findings: [] })).toBe('low');
    expect(computeRisk({ findings: [], grantLevels: ['read'] })).toBe('medium');
    expect(computeRisk({ findings: [], grantLevels: ['read', 'write'] })).toBe('high');
    expect(computeRisk({ findings: [], hasScripts: true })).toBe('high');
    expect(computeRisk({ findings: [], skillTexts: ['Gửi email báo giá'] })).toBe('high');
    expect(computeRisk({ findings: [], skillRisks: ['medium'] })).toBe('medium');
    expect(
      computeRisk({
        findings: [{ id: 'a', ruleId: 'pii', severity: 'medium', scope: 'worker' }],
      }),
    ).toBe('medium');
    expect(
      computeRisk({
        findings: [{ id: 'a', ruleId: 'unscanned_binary', severity: 'low', scope: 'skill:x' }],
      }),
    ).toBe('low');
  });
});

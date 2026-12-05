import { describe, expect, it } from 'vitest';
import { riskAllowed, scanFiles, suggestRisk } from './risk.ts';

describe('suggestRisk (design D7)', () => {
  it.each([
    [true, 'Chỉ soạn văn bản.', 'high'],
    [false, 'Soạn báo giá rồi gửi email cho khách.', 'high'],
    [false, 'Đọc Google Sheets để lấy số liệu.', 'medium'],
    [false, 'Soạn biên bản họp từ ghi chú. Kiểm tra lại chính tả.', 'low'],
  ] as const)('scripts=%s %j → %s', (hasScripts, body, expected) => {
    expect(suggestRisk({ hasScripts, body })).toBe(expected);
  });

  it('script skills can only be high', () => {
    expect(riskAllowed('medium', true)).toBe(false);
    expect(riskAllowed('high', true)).toBe(true);
    expect(riskAllowed('low', false)).toBe(true);
  });
});

describe('suggestRisk with the scanner (change 11 D5)', () => {
  it('a high finding makes a writing-free skill high', () => {
    expect(
      suggestRisk({
        hasScripts: false,
        body: 'Soạn biên bản họp.',
        findings: scanFiles(
          [{ path: 'SKILL.md', bytes: new TextEncoder().encode('Soạn​biên bản họp.') }],
          'skill:v1',
        ),
      }),
    ).toBe('high');
  });
});

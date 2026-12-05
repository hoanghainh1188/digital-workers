import { neededLevel } from '@dw/scanner';
import { describe, expect, it } from 'vitest';
import { CONNECTORS, connectorByKey } from '../src/registry.ts';

/** Change add-review-and-scanner task 3.5: every connector brings its excess-grant words. */
describe('reviewKeywords', () => {
  it.each(CONNECTORS.map((connector) => [connector.key, connector] as const))(
    '%s declares nouns and verbs for every level',
    (_key, connector) => {
      const words = connector.texts.reviewKeywords;
      expect(words.nouns.length).toBeGreaterThan(0);
      for (const level of ['read', 'draft', 'write'] as const) {
        expect(words.verbs[level].length).toBeGreaterThan(0);
      }
    },
  );

  const sheets = connectorByKey('google_sheets')?.texts.reviewKeywords;
  const email = connectorByKey('email')?.texts.reviewKeywords;

  it.each([
    ['tóm tắt email khách gửi mỗi sáng', 'read', null],
    ['gửi báo cáo tuần cho anh Nam qua email', 'write', null],
    ['trả lời email khách hỏi giá', 'write', null],
    ['cập nhật bảng đơn hàng khi khách đặt', null, 'write'],
    ['đọc email đơn hàng, ghi số đơn mới vào bảng tính', 'read', 'write'],
    ['soạn thư nháp trả lời khách', 'draft', null],
  ] as const)('design D4 table with the real words: %j', (text, emailLevel, sheetsLevel) => {
    if (!sheets || !email) throw new Error('connectors missing');
    expect(neededLevel(text, email)).toBe(emailLevel);
    expect(neededLevel(text, sheets)).toBe(sheetsLevel);
  });
});

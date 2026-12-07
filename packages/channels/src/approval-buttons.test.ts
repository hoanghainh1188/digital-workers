import { describe, expect, it } from 'vitest';
import {
  approvalCallbackData,
  approvalKeyboard,
  parseApprovalCallback,
} from './approval-buttons.ts';

describe('Telegram approval buttons (add-approval-inbox 5.1)', () => {
  // A fixed id with no digits of the card's content: a random one could contain "285".
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

  it('callback data is at most 64 bytes and holds only the id and the choice', () => {
    for (const choice of ['a', 'c', 'x', 'r'] as const) {
      const data = approvalCallbackData(id, choice);
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(data).toBe(`ap:${id}:${choice}`);
      expect(parseApprovalCallback(data)).toEqual({ approvalId: id, choice });
    }
    expect(parseApprovalCallback(`ap:${id}:z`)).toBeNull();
    expect(parseApprovalCallback('ap:not-an-id:a')).toBeNull();
    expect(parseApprovalCallback(undefined)).toBeNull();
  });

  it('carries no content of the action in any button', () => {
    const card = {
      approvalId: id,
      text: 'Gửi tới minhphat.dl@gmail.com: "Báo giá 285.000đ"',
      buttons: 'decide' as const,
      webUrl: 'https://app.example.vn/approvals/x',
    };
    const keyboard = JSON.stringify(approvalKeyboard(card));
    expect(keyboard).not.toContain('minhphat');
    expect(keyboard).not.toContain('285');
  });

  it('decide: Đồng ý, Từ chối and the web link (https only); confirm: Gửi / Thôi; none: no keyboard', () => {
    const decide = approvalKeyboard({
      approvalId: id,
      text: '',
      buttons: 'decide',
      webUrl: 'https://a.vn/x',
    });
    expect(decide?.inline_keyboard.flat().map((button) => button.text)).toEqual([
      '✅ Đồng ý',
      '❌ Từ chối',
      '✏️ Xem đủ / sửa trên web',
    ]);
    const local = approvalKeyboard({
      approvalId: id,
      text: '',
      buttons: 'decide',
      webUrl: 'http://localhost:5173/x',
    });
    expect(local?.inline_keyboard.flat()).toHaveLength(2);
    const confirm = approvalKeyboard({ approvalId: id, text: '', buttons: 'confirm' });
    expect(confirm?.inline_keyboard.flat().map((button) => button.text)).toEqual(['Gửi', 'Thôi']);
    expect(approvalKeyboard({ approvalId: id, text: '', buttons: 'none' })).toBeUndefined();
  });
});

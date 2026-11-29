import { describe, expect, it } from 'vitest';
import { addressedToWorker } from './addressed.ts';

const bot = { id: 900, username: 'MinhBaoGiaBot' };
const group = { type: 'supergroup' };

describe('addressedToWorker (design D6, FR-05-04)', () => {
  it('a 1:1 message is always addressed', () => {
    expect(addressedToWorker({ chat: { type: 'private' }, text: 'báo giá' }, bot)).toEqual({
      addressed: true,
      text: 'báo giá',
    });
  });

  it('a group message without mention or reply is not addressed', () => {
    expect(addressedToWorker({ chat: group, text: 'trưa nay ăn gì' }, bot).addressed).toBe(false);
  });

  it('@bot mention, case-insensitive, is removed from the text', () => {
    const text = '@minhbaogiabot báo giá 20 thùng';
    expect(
      addressedToWorker(
        { chat: group, text, entities: [{ type: 'mention', offset: 0, length: 14 }] },
        bot,
      ),
    ).toEqual({ addressed: true, text: 'báo giá 20 thùng' });
  });

  it('a mention of someone else does not count', () => {
    const text = '@anhTuan xem giúp';
    expect(
      addressedToWorker(
        { chat: group, text, entities: [{ type: 'mention', offset: 0, length: 8 }] },
        bot,
      ).addressed,
    ).toBe(false);
  });

  it('text_mention of the bot counts', () => {
    expect(
      addressedToWorker(
        {
          chat: group,
          text: 'Minh ơi',
          entities: [{ type: 'text_mention', offset: 0, length: 4, user: { id: 900 } }],
        },
        bot,
      ).addressed,
    ).toBe(true);
  });

  it('/command@bot counts, /command@otherbot does not', () => {
    const own = '/baogia@MinhBaoGiaBot 20 thùng';
    expect(
      addressedToWorker(
        { chat: group, text: own, entities: [{ type: 'bot_command', offset: 0, length: 21 }] },
        bot,
      ),
    ).toEqual({ addressed: true, text: '/baogia 20 thùng' });
    const other = '/baogia@OtherBot';
    expect(
      addressedToWorker(
        { chat: group, text: other, entities: [{ type: 'bot_command', offset: 0, length: 16 }] },
        bot,
      ).addressed,
    ).toBe(false);
  });

  it('a reply to the bot counts; a reply to someone else does not', () => {
    expect(
      addressedToWorker(
        { chat: group, text: 'thêm 5 thùng', reply_to_message: { from: { id: 900 } } },
        bot,
      ).addressed,
    ).toBe(true);
    expect(
      addressedToWorker({ chat: group, text: 'ok', reply_to_message: { from: { id: 1 } } }, bot)
        .addressed,
    ).toBe(false);
  });

  it('offsets are UTF-16: emoji before the mention', () => {
    const text = '🙏 @MinhBaoGiaBot giúp';
    expect(
      addressedToWorker(
        { chat: group, text, entities: [{ type: 'mention', offset: 3, length: 14 }] },
        bot,
      ),
    ).toEqual({ addressed: true, text: '🙏 giúp' });
  });
});

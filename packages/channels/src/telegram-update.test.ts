import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseTelegramUpdate } from './telegram-update.ts';

const bot = { id: 900, username: 'MinhBaoGiaBot' };
const fixture = async (name: string): Promise<unknown> =>
  JSON.parse(
    await readFile(new URL(`../test/fixtures/telegram/${name}.json`, import.meta.url), 'utf8'),
  );

describe('parseTelegramUpdate (design D2, D6)', () => {
  it('1:1 text: addressed, sender, unknown fields ignored', async () => {
    expect(parseTelegramUpdate(await fixture('direct'), bot)).toEqual({
      kind: 'message',
      updateId: 10,
      chat: { id: '5001', type: 'direct', title: '' },
      sender: { id: '5001', displayName: 'Lan Nguyễn', username: 'lannguyen' },
      messageId: '1',
      receivedAt: new Date(1764387000 * 1000),
      text: 'Báo giá 20 thùng nước',
      addressed: true,
      hasMedia: false,
      replyTo: null,
    });
  });

  it('group mention: addressed, @bot removed', async () => {
    expect(parseTelegramUpdate(await fixture('group-mention'), bot)).toMatchObject({
      kind: 'message',
      chat: { id: '-1005001', type: 'group', title: 'Kinh doanh miền Nam' },
      text: 'báo giá 20 thùng',
      addressed: true,
    });
  });

  it('group message without mention: not addressed', async () => {
    expect(parseTelegramUpdate(await fixture('group-plain'), bot)).toMatchObject({
      kind: 'message',
      addressed: false,
    });
  });

  it('reply to the bot: addressed, replied text kept as data', async () => {
    expect(parseTelegramUpdate(await fixture('group-reply'), bot)).toMatchObject({
      kind: 'message',
      addressed: true,
      replyTo: { messageId: '99', text: 'Báo giá 20 thùng: 2.400.000đ' },
    });
  });

  it('bot added to a group / kicked', async () => {
    expect(parseTelegramUpdate(await fixture('added-to-group'), bot)).toEqual({
      kind: 'membership',
      updateId: 14,
      chat: { id: '-1007777', type: 'group', title: 'Nhóm lạ' },
      by: { id: '6001', displayName: 'Người Lạ', username: null },
      joined: true,
    });
    expect(parseTelegramUpdate(await fixture('kicked'), bot)).toMatchObject({
      kind: 'membership',
      joined: false,
    });
  });

  it('a photo is media, its caption is not the text', async () => {
    expect(parseTelegramUpdate(await fixture('photo'), bot)).toMatchObject({
      kind: 'message',
      hasMedia: true,
      text: '',
      addressed: true,
    });
  });

  it('edited messages, service messages and garbage are ignored', async () => {
    expect(parseTelegramUpdate(await fixture('edited'), bot)).toEqual({
      kind: 'ignore',
      updateId: 17,
      reason: 'edited',
    });
    expect(parseTelegramUpdate(await fixture('service'), bot)).toMatchObject({
      kind: 'ignore',
      reason: 'service',
    });
    expect(parseTelegramUpdate({ update_id: 5, message: { nope: true } }, bot)).toEqual({
      kind: 'ignore',
      updateId: 5,
      reason: 'invalid',
    });
    expect(parseTelegramUpdate('not json', bot)).toEqual({
      kind: 'ignore',
      updateId: null,
      reason: 'invalid',
    });
  });

  it('a group upgraded to a supergroup', async () => {
    expect(parseTelegramUpdate(await fixture('migrated'), bot)).toEqual({
      kind: 'migrated',
      updateId: 18,
      fromChatId: '-5001',
      toChatId: '-1005009',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { parseZaloUpdate, zaloUpdateId } from './zalo-update.ts';

/** Bodies follow zalo-probe.md 0.1 / 0.4 (ids masked there; any 20-character string here). */

const USER = '9a1b2c3d4e5f6a7b8c9d';
const MSG = 'f0e1d2c3b4a596877869';

const base = (eventName: string, extra: Record<string, unknown> = {}, overrides = {}) => ({
  event_name: eventName,
  message: {
    date: 1796561359063,
    chat: { chat_type: 'PRIVATE', id: USER },
    message_id: MSG,
    from: { id: USER, is_bot: false, display_name: 'Chị Lan' },
    ...extra,
    ...overrides,
  },
});

describe('parseZaloUpdate (design D3)', () => {
  it('a text message is a request', () => {
    const parsed = parseZaloUpdate(
      base('message.text.received', { message_type: 'CHAT_TEXT', text: '  Xin chào ' }),
    );
    expect(parsed).toEqual({
      kind: 'message',
      updateId: zaloUpdateId(MSG),
      messageId: MSG,
      chatId: USER,
      sender: { id: USER, displayName: 'Chị Lan' },
      receivedAt: new Date(1796561359063),
      content: { type: 'text', text: 'Xin chào' },
    });
  });

  it('a link message carries no text and becomes the fixed link reply', () => {
    const parsed = parseZaloUpdate(
      base('message.link.received', {
        message_type: 'CHAT_LINK',
        link_url: 'https://vnexpress.net/',
        title: 't',
        description: 'd',
        thumbnail_url: 'https://x',
      }),
    );
    expect(parsed).toMatchObject({ kind: 'message', content: { type: 'link' } });
  });

  it.each([
    ['message.image.received', { photo_url: 'https://x', caption: 'c' }],
    ['message.sticker.received', { sticker: 's', sticker_url: 'https://x' }],
    ['message.voice.received', { voice_url: 'https://x' }],
    ['message.file.received', { file_url: 'https://x', file_name: 'a.pdf', file_size: 10 }],
  ])('%s is a file', (eventName, extra) => {
    expect(parseZaloUpdate(base(eventName, extra))).toMatchObject({
      kind: 'message',
      content: { type: 'file' },
    });
  });

  it('webhook.test (no from / chat, date in seconds) is ignored quietly', () => {
    expect(
      parseZaloUpdate({
        event_name: 'webhook.test',
        message: {
          date: 1796564810,
          message_id: 'webhook-test',
          text: 'Zalo Bot Platform webhook test - please respond with HTTP 200',
        },
      }),
    ).toEqual({ kind: 'ignore', reason: 'webhook_test', eventName: null });
  });

  it('group and unknown chat types are dropped', () => {
    for (const chatType of ['GROUP', 'SOMETHING']) {
      expect(
        parseZaloUpdate(
          base(
            'message.text.received',
            { text: 'hi' },
            { chat: { chat_type: chatType, id: 'g1' } },
          ),
        ),
      ).toMatchObject({ kind: 'ignore', reason: 'not_private' });
    }
  });

  it('a message from a bot is dropped', () => {
    expect(
      parseZaloUpdate(
        base('message.text.received', { text: 'hi' }, { from: { id: 'b', is_bot: true } }),
      ),
    ).toMatchObject({ kind: 'ignore', reason: 'not_a_person' });
  });

  it('unsupported is dropped silently; another event is dropped with its name', () => {
    expect(parseZaloUpdate(base('message.unsupported.received'))).toMatchObject({
      kind: 'ignore',
      reason: 'unsupported',
    });
    expect(parseZaloUpdate(base('message.reaction.received'))).toEqual({
      kind: 'ignore',
      reason: 'unknown_event',
      eventName: 'message.reaction.received',
    });
  });

  it('a body missing required fields is invalid', () => {
    expect(parseZaloUpdate({ message: {} })).toMatchObject({ reason: 'invalid' });
    expect(parseZaloUpdate(null)).toMatchObject({ reason: 'invalid' });
    expect(
      parseZaloUpdate({
        event_name: 'message.text.received',
        message: { message_id: 'x', date: 1 },
      }),
    ).toMatchObject({ reason: 'invalid' });
  });

  it('removes U+0000 from text and names', () => {
    const parsed = parseZaloUpdate(
      base(
        'message.text.received',
        { text: 'a\u0000b' },
        { from: { id: USER, display_name: 'L\u0000an' } },
      ),
    );
    expect(parsed).toMatchObject({
      content: { type: 'text', text: 'ab' },
      sender: { displayName: 'Lan' },
    });
  });
});

describe('zaloUpdateId (design D4)', () => {
  it('is stable, a safe integer, and differs between messages', () => {
    const one = zaloUpdateId(MSG);
    expect(zaloUpdateId(MSG)).toBe(one);
    expect(Number.isSafeInteger(one)).toBe(true);
    expect(zaloUpdateId('another-message-id00')).not.toBe(one);
  });
});

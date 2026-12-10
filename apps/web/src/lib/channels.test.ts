import { describe, expect, it } from 'vitest';
import { t } from '../i18n/t.ts';
import {
  accountHandle,
  botState,
  CHANNEL_ERROR_KEYS,
  channelErrorKey,
  countGroups,
  type GroupView,
  leftReasonKey,
  normalizeCodeInput,
} from './channels.ts';

const bot = { status: 'active' as const, privacyWarning: false };

describe('botState (spec channel-screen "Trạng thái bot trên web")', () => {
  it('a healthy bot is running', () => {
    expect(botState(bot)).toEqual({ label: 'channels.state.active', tone: 'success' });
  });

  it('privacy mode on asks for a fix without blocking', () => {
    expect(botState({ ...bot, privacyWarning: true }).label).toBe('channels.state.privacy');
  });

  it('an unverified Zalo webhook is "Chưa nhận tin thử"', () => {
    expect(botState({ ...bot, warning: 'webhook_unverified' }).label).toBe(
      'channels.state.unverified',
    );
  });

  it('a revoked token wins over every warning', () => {
    expect(botState({ status: 'error', privacyWarning: true }).label).toBe('channels.state.error');
  });
});

describe('countGroups (0.2 #325)', () => {
  it('counts registered and pending, not rejected or left', () => {
    const statuses: GroupView['status'][] = [
      'registered',
      'registered',
      'pending',
      'rejected',
      'left',
    ];
    expect(countGroups(statuses.map((status) => ({ status })))).toEqual({
      registered: 2,
      pending: 1,
    });
  });
});

describe('leftReasonKey', () => {
  it('names each known reason and falls back for others', () => {
    expect(leftReasonKey({ status: 'left', leftReason: 'pending_expired' })).toBe(
      'channels.group.left.pending_expired',
    );
    expect(leftReasonKey({ status: 'rejected', leftReason: null })).toBe(
      'channels.group.left.rejected',
    );
    expect(leftReasonKey({ status: 'left', leftReason: 'something_new' })).toBe(
      'channels.group.left.other',
    );
  });
});

describe('channel error messages (design D4)', () => {
  const D4_CODES = [
    'TOKEN_INVALID',
    'NOT_A_BOT',
    'BOT_IN_USE',
    'CHANNEL_EXISTS',
    'WORKER_OFFBOARDED',
    'TELEGRAM_UNAVAILABLE',
    'ZALO_UNAVAILABLE',
    'PUBLIC_URL_NOT_CONFIGURED',
    'PUBLIC_URL_NOT_HTTPS',
    'NO_CHANNEL',
    'GROUP_STATE',
    'CODE_INVALID',
    'ACCOUNT_TAKEN',
    'TOO_MANY_ATTEMPTS',
  ];

  it('every code of the table has its own sentence, never the raw code', () => {
    for (const code of D4_CODES) {
      const key = channelErrorKey(code);
      expect(key).not.toBe('channels.error.generic');
      expect(t(key)).not.toContain(code);
    }
    expect(Object.keys(CHANNEL_ERROR_KEYS)).toEqual(expect.arrayContaining(D4_CODES));
  });

  it('an unknown code gets the generic sentence', () => {
    expect(channelErrorKey('SOMETHING_ELSE')).toBe('channels.error.generic');
  });

  it('a bad Zalo token says Zalo', () => {
    expect(t(channelErrorKey('TOKEN_INVALID', 'zalo'))).toContain('Zalo');
    expect(t(channelErrorKey('TOKEN_INVALID', 'telegram'))).toContain('Telegram');
  });

  it('too many attempts says "tối đa 1 giờ"', () => {
    expect(t(channelErrorKey('TOO_MANY_ATTEMPTS'))).toBe(
      'Bạn nhập sai quá nhiều lần. Thử lại sau ít phút (tối đa 1 giờ).',
    );
  });
});

describe('link code input (task 4.2)', () => {
  it('upper-cases and drops spaces and hyphens', () => {
    expect(normalizeCodeInput(' k7q2 mz4x ')).toBe('K7Q2MZ4X');
    expect(normalizeCodeInput('k7q2-mz4x')).toBe('K7Q2MZ4X');
  });

  it('keeps at most 8 characters', () => {
    expect(normalizeCodeInput('K7Q2MZ4XYZ')).toBe('K7Q2MZ4X');
  });

  it('Telegram usernames get an @, Zalo ones do not', () => {
    expect(accountHandle({ kind: 'telegram', username: 'lan' })).toBe('@lan');
    expect(accountHandle({ kind: 'zalo', username: null })).toBeNull();
  });
});

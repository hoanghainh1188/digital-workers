import { isReportMinute, MORNING_REPORT_DAYS, MORNING_REPORT_DEFAULT_MINUTE } from '@dw/db';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import {
  isBotNotAllowed,
  minuteLabel,
  REPORT_DAYS,
  REPORT_DEFAULT_MINUTE,
  REPORT_MINUTES,
  recipientChannel,
  testSendFailure,
} from './morning-report.ts';

describe('REPORT_MINUTES', () => {
  it('06:00 – 10:00 every 30 minutes, exactly the times the API accepts', () => {
    expect(REPORT_MINUTES.map(minuteLabel)).toEqual([
      '06:00',
      '06:30',
      '07:00',
      '07:30',
      '08:00',
      '08:30',
      '09:00',
      '09:30',
      '10:00',
    ]);
    for (const minute of REPORT_MINUTES) expect(isReportMinute(minute)).toBe(true);
    for (const minute of [330, 495, 630]) expect(isReportMinute(minute)).toBe(false);
    expect(REPORT_DEFAULT_MINUTE).toBe(MORNING_REPORT_DEFAULT_MINUTE);
    expect([...REPORT_DAYS]).toEqual([...MORNING_REPORT_DAYS]);
  });
});

describe('recipientChannel', () => {
  it('Telegram through the bot when linked and a bot is in use', () => {
    expect(recipientChannel({ telegramLinked: true, botUsername: 'huy_bot' })).toEqual({
      kind: 'telegram',
      botUsername: 'huy_bot',
    });
  });

  it('not linked → email, whatever bot was picked', () => {
    expect(recipientChannel({ telegramLinked: false, botUsername: 'huy_bot' })).toEqual({
      kind: 'not_linked',
    });
    expect(recipientChannel({ telegramLinked: false, botUsername: null })).toEqual({
      kind: 'not_linked',
    });
  });

  it('linked but no bot → email', () => {
    expect(recipientChannel({ telegramLinked: true, botUsername: null })).toEqual({
      kind: 'no_bot',
    });
  });
});

describe('errors', () => {
  it('reads 429 and bot_not_allowed', () => {
    expect(testSendFailure(new ApiError(429, 'TOO_MANY_REQUESTS'))).toBe('limited');
    expect(testSendFailure(new ApiError(500, 'SEND_FAILED'))).toBe('failed');
    expect(testSendFailure(new TypeError('network'))).toBe('failed');
    const notAllowed = new ApiError(400, 'VALIDATION_ERROR', [
      { path: 'telegramWorkerChannelId', message: 'bot_not_allowed' },
    ]);
    expect(isBotNotAllowed(notAllowed)).toBe(true);
    expect(isBotNotAllowed(new ApiError(400, 'VALIDATION_ERROR', []))).toBe(false);
  });
});

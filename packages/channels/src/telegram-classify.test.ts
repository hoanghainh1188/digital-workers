import { GrammyError, HttpError } from 'grammy';
import { describe, expect, it } from 'vitest';
import { classify } from './telegram.ts';

const grammy = (code: number, retryAfter?: number) =>
  new GrammyError(
    'x',
    {
      ok: false,
      error_code: code,
      description: 'x',
      ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}),
    },
    'sendMessage',
    { text: 'nội dung' },
  );

describe('classify Telegram errors (design D1a, 0.2 #164)', () => {
  it('429 is retried after retry_after', () => {
    expect(classify(grammy(429, 3))).toEqual({ kind: 'retry', code: 'telegram_429', waitMs: 3000 });
  });

  it('401 / 404 mean the token is gone', () => {
    expect(classify(grammy(401)).kind).toBe('revoked');
    expect(classify(grammy(404)).kind).toBe('revoked');
  });

  it('5xx and 4xx are never sent again: Telegram may have delivered it', () => {
    expect(classify(grammy(502))).toEqual({ kind: 'permanent', code: 'telegram_502' });
    expect(classify(grammy(403))).toEqual({ kind: 'permanent', code: 'telegram_403' });
  });

  it('a request that never left is retried; a timeout is not', () => {
    const refused = Object.assign(new Error('connect'), { code: 'ECONNREFUSED' });
    expect(classify(new HttpError('net', refused)).kind).toBe('retry');
    const timeout = Object.assign(new Error('aborted'), { name: 'AbortError' });
    expect(classify(new HttpError('net', timeout))).toEqual({ kind: 'permanent', code: 'network' });
    expect(classify(new Error('?')).kind).toBe('permanent');
  });

  it('the code carries no content of the payload', () => {
    expect(JSON.stringify(classify(grammy(400)))).not.toContain('nội dung');
  });
});

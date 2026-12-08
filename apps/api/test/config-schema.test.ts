import { describe, expect, it } from 'vitest';
import { apiConfigSchema } from '../src/config.ts';

/** Chat-channel settings (change add-channel-telegram task 4.1). */

const base = {
  DATABASE_URL: 'postgres://dw_app:pw@127.0.0.1:5432/dw',
  BETTER_AUTH_SECRET: 'x'.repeat(40),
  BETTER_AUTH_URL: 'https://app.dw.vn',
  SMTP_URL: 'smtp://127.0.0.1:1',
  MAIL_FROM: 'noreply@dw.test',
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('api config: chat channels', () => {
  it('defaults the Bot API root and leaves PUBLIC_BASE_URL unset when empty', () => {
    const config = apiConfigSchema.parse({ ...base, PUBLIC_BASE_URL: '' });
    expect(config.TELEGRAM_API_ROOT).toBe('https://api.telegram.org');
    expect(config.PUBLIC_BASE_URL).toBeUndefined();
  });

  it('accepts http locally but requires https in production', () => {
    expect(
      apiConfigSchema.safeParse({ ...base, PUBLIC_BASE_URL: 'http://tunnel.test' }).success,
    ).toBe(true);
    const production = apiConfigSchema.safeParse({
      ...base,
      NODE_ENV: 'production',
      PUBLIC_BASE_URL: 'http://staging.dw.vn',
    });
    expect(production.success).toBe(false);
    expect(production.error?.issues[0]?.path).toEqual(['PUBLIC_BASE_URL']);
    expect(
      apiConfigSchema.safeParse({
        ...base,
        NODE_ENV: 'production',
        PUBLIC_BASE_URL: 'https://staging.dw.vn',
      }).success,
    ).toBe(true);
  });

  it('rejects a Bot API root that is not a URL', () => {
    expect(apiConfigSchema.safeParse({ ...base, TELEGRAM_API_ROOT: 'telegram' }).success).toBe(
      false,
    );
  });
});

describe('api config: skill builder caps (add-skill-builder-vi 5.3)', () => {
  it('defaults to 20.000đ per session, 10 trial runs, 100.000đ per member a day', () => {
    const config = apiConfigSchema.parse(base);
    expect(config.SKILL_BUILDER_MAX_VND).toBe(20_000);
    expect(config.SKILL_BUILDER_MAX_TRIALS).toBe(10);
    expect(config.SKILL_BUILDER_MAX_VND_PER_DAY).toBe(100_000);
  });

  it('names every wrong cap in one result', () => {
    const result = apiConfigSchema.safeParse({
      ...base,
      SKILL_BUILDER_MAX_VND: '1e4',
      SKILL_BUILDER_MAX_TRIALS: '0',
      SKILL_BUILDER_MAX_VND_PER_DAY: 'nhiều',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0]).sort()).toEqual([
      'SKILL_BUILDER_MAX_TRIALS',
      'SKILL_BUILDER_MAX_VND',
      'SKILL_BUILDER_MAX_VND_PER_DAY',
    ]);
  });
});

import { z } from 'zod';

const portNumber = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(65_535));

/**
 * TCP port: digits only (no '0x10', '1e3', ' 80'), 1–65535. A blank value counts
 * as unset, so `PORT=` in an env file falls back to `fallback` instead of port 0.
 */
function port(fallback: number) {
  return z.preprocess(
    (value) => (value === undefined || value === '' ? String(fallback) : value),
    portNumber,
  );
}

/** Whole number 1–`max`, digits only; blank or unset means `fallback` (0.2 #123). */
function positiveInt(fallback: number, max: number) {
  return z.preprocess(
    (value) => (value === undefined || value === '' ? String(fallback) : value),
    z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(1).max(max)),
  );
}

/**
 * Skill builder caps (change add-skill-builder-vi D7): per session in VND, trial runs per
 * session, and per member per Vietnam day in VND. The api checks them before queuing a turn,
 * the runner again before each model call.
 */
const skillBuilderLimits = {
  SKILL_BUILDER_MAX_VND: positiveInt(20_000, 10_000_000),
  SKILL_BUILDER_MAX_TRIALS: positiveInt(10, 100),
  SKILL_BUILDER_MAX_VND_PER_DAY: positiveInt(100_000, 100_000_000),
} as const;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Master key for secrets (spec secret-encryption): base64 of exactly 32 bytes.
 * Produces the decoded bytes. Failures carry only a reason, never the value.
 */
const encryptionKey = z
  .string()
  .trim()
  .min(1)
  .refine((value) => BASE64.test(value) && Buffer.from(value, 'base64').length === 32, {
    message: 'must be 32 bytes, base64-encoded',
  })
  .transform((value) => Buffer.from(value, 'base64'));

/**
 * `DEMO_ACTIONS=1` turns on the test action "Gửi tin thử ra ngoài" (change add-approval-inbox
 * D1, 0.2 #189). Staging only: `demoActionsGuard` refuses it in production.
 */
const demoActions = z
  .enum(['0', '1', ''])
  .default('0')
  .transform((value) => value === '1');

/** Adds a config issue when DEMO_ACTIONS is on in production (the process must not start). */
export function demoActionsGuard(
  config: { NODE_ENV: string; DEMO_ACTIONS: boolean },
  ctx: z.RefinementCtx,
): void {
  if (config.NODE_ENV === 'production' && config.DEMO_ACTIONS) {
    ctx.addIssue({ code: 'custom', path: ['DEMO_ACTIONS'], message: 'not allowed in production' });
  }
}

/** `provider:model`, e.g. `anthropic:claude-sonnet-5-5` (0.2 #131). Runner and api (#287). */
const workerModel = z
  .string()
  .default('anthropic:claude-sonnet-5-5')
  .pipe(z.string().regex(/^(anthropic|openai):[A-Za-z0-9._-]{1,100}$/))
  .transform((value) => {
    const [provider, id] = value.split(':') as ['anthropic' | 'openai', string];
    return { provider, id } as const;
  });

/** Reusable environment field schemas shared by every process. */
export const envFields = {
  encryptionKey,
  databaseUrl: z.url({ protocol: /^postgres(ql)?$/ }),
  port,
  positiveInt,
  skillBuilderLimits,
  host: z.string().min(1),
  logLevel: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  nodeEnv: z.enum(['development', 'test', 'production']).default('development'),
  /** Telegram Bot API root; tests point it at the fake Bot API (add-channel-telegram D13). */
  telegramApiRoot: z.url({ protocol: /^https?$/ }).default('https://api.telegram.org'),
  /** Zalo Bot Platform (change add-channel-zalo-dm D1); tests point it at the fake Zalo. */
  zaloApiBase: z.url({ protocol: /^https?$/ }).default('https://bot-api.zaloplatforms.com'),
  demoActions,
  workerModel,
} as const;

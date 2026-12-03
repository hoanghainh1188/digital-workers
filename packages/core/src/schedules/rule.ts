import { z } from 'zod';

/** Limits of a schedule (0.2 #195). */
export const SCHEDULE_LIMITS = {
  perWorker: 10,
  instructionMax: 2000,
  stepMinutes: 15,
  /** A due time later than this is skipped as `late` (0.2 #199). */
  lateMinutes: 60,
  /** Consecutive failures that turn a schedule off (0.2 #200). */
  maxFailureStreak: 3,
} as const;

export const SCHEDULE_REPEATS = ['daily', 'weekly', 'monthly'] as const;
export type ScheduleRepeat = (typeof SCHEDULE_REPEATS)[number];

export const SCHEDULE_DESTINATIONS = ['web', 'telegram_dm', 'group'] as const;
export type ScheduleDestination = (typeof SCHEDULE_DESTINATIONS)[number];

/**
 * When a schedule runs. `weekdays` is a bitmask, bit 0 = Monday … bit 6 = Sunday.
 * `monthDay` 1–28, or 0 for the last day of the month. Time is Vietnam time.
 */
export interface ScheduleRule {
  readonly repeat: ScheduleRepeat;
  readonly weekdays: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
}

const MINUTES_PER_DAY = 24 * 60;
const ALL_WEEKDAYS = 0b1111111;

export const scheduleRuleSchema = z
  .object({
    repeat: z.enum(SCHEDULE_REPEATS),
    weekdays: z.number().int().min(1).max(ALL_WEEKDAYS).nullable(),
    monthDay: z.number().int().min(0).max(28).nullable(),
    minuteOfDay: z
      .number()
      .int()
      .min(0)
      .max(MINUTES_PER_DAY - SCHEDULE_LIMITS.stepMinutes)
      .refine((m) => m % SCHEDULE_LIMITS.stepMinutes === 0, 'minute_step'),
  })
  .superRefine((rule, ctx) => {
    const needsWeekdays = rule.repeat === 'weekly';
    const needsMonthDay = rule.repeat === 'monthly';
    if (needsWeekdays !== (rule.weekdays !== null)) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'weekdays_mismatch' });
    }
    if (needsMonthDay !== (rule.monthDay !== null)) {
      ctx.addIssue({ code: 'custom', path: ['monthDay'], message: 'month_day_mismatch' });
    }
  });

export const scheduleInstructionSchema = z
  .string()
  .trim()
  .min(1)
  .max(SCHEDULE_LIMITS.instructionMax);

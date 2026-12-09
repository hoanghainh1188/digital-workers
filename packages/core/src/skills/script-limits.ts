/**
 * Limits of one skill script run (change add-skill-scripts D4, 0.2 #289, #296). Product rules,
 * not configuration: changing one means changing the spec.
 */
export const SCRIPT_RUN_MAX_MS = 120_000;
export const SCRIPT_INPUT_MAX_FILES = 5;
export const SCRIPT_INPUT_MAX_BYTES = 10 * 1024 * 1024;
export const SCRIPT_OUTPUT_MAX_FILES = 10;
export const SCRIPT_OUTPUT_MAX_BYTES = 20 * 1024 * 1024;
export const SCRIPT_LOG_TAIL_BYTES = 4 * 1024;
export const SCRIPT_RUNS_PER_TASK = 3;
export const SCRIPT_TRIALS_PER_REVIEW = 10;
export const SCRIPT_REQUEST_MAX_CHARS = 2_000;
/** A trial row still 'running' after this is interrupted by the sweep (D9). */
export const SCRIPT_RUN_STALE_MS = 5 * 60_000;
/** The trial job polls the stop flag this often (D9). */
export const SCRIPT_STOP_POLL_MS = 2_000;

/** Why a run ended other than "succeeded", or why it never started. */
export const SCRIPT_ERROR_CODES = [
  // refused before anything is sent to the provider
  'sandbox_unavailable',
  'no_sandbox_price',
  'no_model_price',
  'insufficient_credit',
  'input_too_large',
  'script_not_found',
  // ended runs
  'script_timeout',
  'stopped',
  'output_too_large',
  'execution_time_exceeded',
  /** Another error of the code execution tool; the provider's own code is in the log. */
  'tool_error',
  'provider_error',
  'interrupted',
] as const;
export type ScriptErrorCode = (typeof SCRIPT_ERROR_CODES)[number];

/** Input files: sizes only (content stays with the caller). */
export function inputsWithinLimits(sizes: readonly number[]): boolean {
  if (sizes.length > SCRIPT_INPUT_MAX_FILES) return false;
  return sizes.reduce((sum, size) => sum + size, 0) <= SCRIPT_INPUT_MAX_BYTES;
}

export function outputsWithinLimits(sizes: readonly number[]): boolean {
  if (sizes.length > SCRIPT_OUTPUT_MAX_FILES) return false;
  return sizes.reduce((sum, size) => sum + size, 0) <= SCRIPT_OUTPUT_MAX_BYTES;
}

/** Run deadline: 120 s, or less when the Task has less time left (D2). */
export function scriptDeadline(startedAt: Date, taskDeadline?: Date | null): Date {
  const own = startedAt.getTime() + SCRIPT_RUN_MAX_MS;
  return new Date(taskDeadline ? Math.min(own, taskDeadline.getTime()) : own);
}

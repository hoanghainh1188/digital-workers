import { describe, expect, it } from 'vitest';
import {
  inputsWithinLimits,
  outputsWithinLimits,
  SCRIPT_ERROR_CODES,
  SCRIPT_INPUT_MAX_BYTES,
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_LOG_TAIL_BYTES,
  SCRIPT_OUTPUT_MAX_BYTES,
  SCRIPT_OUTPUT_MAX_FILES,
  SCRIPT_REQUEST_MAX_CHARS,
  SCRIPT_RUN_MAX_MS,
  SCRIPT_RUNS_PER_TASK,
  SCRIPT_TRIALS_PER_REVIEW,
  scriptDeadline,
} from './script-limits.ts';
import { SCRIPT_ERROR_TEXTS } from './script-texts.vi.ts';

const MB = 1024 * 1024;

describe('script limits (0.2 #289, #296)', () => {
  it('matches the decided values', () => {
    expect({
      SCRIPT_RUN_MAX_MS,
      SCRIPT_INPUT_MAX_FILES,
      SCRIPT_INPUT_MAX_BYTES,
      SCRIPT_OUTPUT_MAX_FILES,
      SCRIPT_OUTPUT_MAX_BYTES,
      SCRIPT_LOG_TAIL_BYTES,
      SCRIPT_RUNS_PER_TASK,
      SCRIPT_TRIALS_PER_REVIEW,
      SCRIPT_REQUEST_MAX_CHARS,
    }).toEqual({
      SCRIPT_RUN_MAX_MS: 120_000,
      SCRIPT_INPUT_MAX_FILES: 5,
      SCRIPT_INPUT_MAX_BYTES: 10 * MB,
      SCRIPT_OUTPUT_MAX_FILES: 10,
      SCRIPT_OUTPUT_MAX_BYTES: 20 * MB,
      SCRIPT_LOG_TAIL_BYTES: 4096,
      SCRIPT_RUNS_PER_TASK: 3,
      SCRIPT_TRIALS_PER_REVIEW: 10,
      SCRIPT_REQUEST_MAX_CHARS: 2000,
    });
  });

  it('input and output limits count files and total bytes', () => {
    expect(inputsWithinLimits([MB, MB, MB, MB, MB])).toBe(true);
    expect(inputsWithinLimits([1, 1, 1, 1, 1, 1])).toBe(false);
    expect(inputsWithinLimits([11 * MB])).toBe(false);
    expect(outputsWithinLimits([20 * MB])).toBe(true);
    expect(outputsWithinLimits([25 * MB])).toBe(false);
  });

  it('deadline is 120 s, or the Task deadline when sooner', () => {
    const start = new Date('2026-12-09T00:00:00Z');
    expect(scriptDeadline(start).getTime() - start.getTime()).toBe(120_000);
    const task = new Date(start.getTime() + 30_000);
    expect(scriptDeadline(start, task)).toEqual(task);
  });

  it('has a Vietnamese sentence for every error code', () => {
    for (const code of SCRIPT_ERROR_CODES) {
      expect(SCRIPT_ERROR_TEXTS[code]).toMatch(/\S/);
    }
  });
});

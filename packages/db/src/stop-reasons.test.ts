import { STOP_REASON_LABELS, stopReasonText } from '@dw/core';
import { describe, expect, it } from 'vitest';
import { STOP_REASONS } from './schema/tasks.ts';

/** The alert card and the task log name every stop reason the database allows (0.2 #305). */
describe('stop reason labels', () => {
  it.each(STOP_REASONS)('%s has a Vietnamese label', (reason) => {
    expect(STOP_REASON_LABELS[reason]).toBeTruthy();
  });

  it('the task log capitalises the shared label', () => {
    expect(stopReasonText('max_charge')).toBe('Quá chi phí một việc');
    expect(stopReasonText('script_timeout')).toBe('Script chạy quá thời gian');
  });

  it('an unknown code shows as is', () => {
    expect(stopReasonText('something_new')).toBe('Something_new');
  });
});

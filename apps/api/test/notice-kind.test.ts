import { describe, expect, it } from 'vitest';
import { noticeKindOf } from '../src/chat/notice-kind.ts';

describe('noticeKindOf (design D1, 0.2 #166)', () => {
  it('is null for user and worker messages, whatever the Task', () => {
    expect(noticeKindOf('user', null, false)).toBeNull();
    expect(noticeKindOf('user', 'stopped', true)).toBeNull();
    expect(noticeKindOf('worker', 'failed', true)).toBeNull();
    expect(noticeKindOf('worker', 'succeeded', true)).toBeNull();
  });

  it('warns for a notice without a Task (intake refused)', () => {
    expect(noticeKindOf('notice', null, false)).toBe('warn');
  });

  it('stops for a notice of a stopped or failed Task', () => {
    expect(noticeKindOf('notice', 'stopped', true)).toBe('stop');
    expect(noticeKindOf('notice', 'failed', true)).toBe('stop');
  });

  it('warns for a notice of a Task cancelled in the queue', () => {
    expect(noticeKindOf('notice', 'cancelled', true)).toBe('warn');
  });

  it('is neutral for a notice of a Task that succeeded or is still going', () => {
    expect(noticeKindOf('notice', 'succeeded', true)).toBeNull();
    expect(noticeKindOf('notice', 'running', true)).toBeNull();
    expect(noticeKindOf('notice', 'queued', true)).toBeNull();
    expect(noticeKindOf('notice', 'collecting', true)).toBeNull();
  });
});

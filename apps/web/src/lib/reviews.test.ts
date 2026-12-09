import type { Finding } from '@dw/core/review';
import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import {
  type AckState,
  ackKey,
  acknowledgedFor,
  allowedRisks,
  excessGrantLabel,
  fullApprovalReady,
  needsFullApproval,
  pendingCountQuery,
  REVIEW_COUNT_REFRESH_MS,
  reviewErrorMessage,
  reviewListPath,
  toggleAck,
} from './reviews.ts';

const finding = (id: string, severity: Finding['severity']): Finding => ({
  id,
  ruleId: 'secret',
  severity,
  scope: 'worker',
});

const three = [finding('a', 'high'), finding('b', 'medium'), finding('c', 'high')];
const note = 'Đã đổi mã bot trong mô tả công việc.';

describe('fullApprovalReady', () => {
  it('read 1 of 3 and no note: two things missing, 2 unread', () => {
    const state = fullApprovalReady({
      viewedByMe: true,
      findings: three,
      acknowledged: new Set(['a']),
      note: '',
    });
    expect(state).toEqual({
      ready: false,
      missing: ['acknowledgements', 'note'],
      unread: 2,
      notable: 3,
      unviewedScripts: [],
    });
  });

  it('a note under 10 characters does not count', () => {
    const state = fullApprovalReady({
      viewedByMe: true,
      findings: three,
      acknowledged: new Set(['a', 'b', 'c']),
      note: '  ngắn  ',
    });
    expect(state.missing).toEqual(['note']);
  });

  it('all read with a note: ready', () => {
    const state = fullApprovalReady({
      viewedByMe: true,
      findings: three,
      acknowledged: new Set(['a', 'b', 'c']),
      note,
    });
    expect(state).toMatchObject({ ready: true, missing: [], unread: 0 });
  });

  it('low findings need no tick', () => {
    const state = fullApprovalReady({
      viewedByMe: true,
      findings: [...three, finding('d', 'low')],
      acknowledged: new Set(['a', 'b', 'c']),
      note,
    });
    expect(state).toMatchObject({ ready: true, notable: 3 });
  });

  it('not viewed or not scanned is missing too', () => {
    expect(
      fullApprovalReady({ viewedByMe: false, findings: [], acknowledged: new Set(), note }).missing,
    ).toEqual(['viewed']);
    expect(
      fullApprovalReady({ viewedByMe: true, findings: null, acknowledged: new Set(), note })
        .missing,
    ).toEqual(['acknowledgements']);
  });
});

describe('acknowledgements', () => {
  it('ticks belong to one scan revision; another revision starts empty', () => {
    const first = ackKey('r1', 1);
    let state: AckState = { key: first, ids: new Set() };
    state = toggleAck(state, first, 'a');
    state = toggleAck(state, first, 'b');
    expect([...acknowledgedFor(state, first)]).toEqual(['a', 'b']);
    expect(acknowledgedFor(state, ackKey('r1', 2)).size).toBe(0);
    state = toggleAck(state, first, 'a');
    expect([...acknowledgedFor(state, first)]).toEqual(['b']);
  });

  it('a tick after a rescan starts from an empty set', () => {
    const state = toggleAck({ key: ackKey('r1', 1), ids: new Set(['a']) }, ackKey('r1', 2), 'b');
    expect([...acknowledgedFor(state, ackKey('r1', 2))]).toEqual(['b']);
  });
});

describe('helpers', () => {
  it('needsFullApproval: high on either side, like the API', () => {
    expect(needsFullApproval('medium', 'medium')).toBe(false);
    expect(needsFullApproval('low', 'medium')).toBe(false);
    expect(needsFullApproval('medium', 'high')).toBe(true);
    expect(needsFullApproval('high', 'high')).toBe(true);
  });

  it('allowedRisks keeps the floor and above', () => {
    expect(allowedRisks('low')).toEqual(['low', 'medium', 'high']);
    expect(allowedRisks('medium')).toEqual(['medium', 'high']);
    expect(allowedRisks('high')).toEqual(['high']);
  });

  it('excessGrantLabel uses the connector level names', () => {
    expect(excessGrantLabel({ connector: 'email', level: 'write', expected: 'draft' })).toBe(
      'có: gửi thư · mô tả cần: soạn nháp',
    );
    expect(excessGrantLabel({ connector: 'google_sheets', level: 'write', expected: 'none' })).toBe(
      'có: ghi · mô tả cần: không cần quyền',
    );
  });

  it('list path: pending vs decided, kind and offset', () => {
    expect(reviewListPath('pending', null)).toBe('/api/reviews?status=pending&limit=50');
    expect(reviewListPath('done', 'promotion', 50)).toBe(
      '/api/reviews?status=decided&limit=50&kind=promotion&offset=50',
    );
  });

  it('the pending count refreshes every minute', () => {
    expect(pendingCountQuery.refetchInterval).toBe(REVIEW_COUNT_REFRESH_MS);
    expect(pendingCountQuery.queryKey).toEqual(['reviews', 'count']);
  });
});

describe('reviewErrorMessage', () => {
  it('uses the review sentences for review codes', () => {
    expect(reviewErrorMessage(new ApiError(409, 'review_changed'))).toBe(
      'Kiểm duyệt đã được quét lại. Tải lại để xem kết quả mới.',
    );
    expect(reviewErrorMessage(new ApiError(409, 'not_pending'))).toContain('đã được quyết');
    expect(reviewErrorMessage(new ApiError(500, 'INTERNAL'))).toBe(
      'Có lỗi xảy ra. Thử lại sau ít phút.',
    );
  });
});

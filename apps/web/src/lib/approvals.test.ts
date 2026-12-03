import { describe, expect, it } from 'vitest';
import {
  APPROVAL_REFRESH_MS,
  type ApprovalGroup,
  approvalCountQuery,
  approvalQuery,
  approvalsQuery,
  clockPercent,
  editedFields,
  groupReasons,
  myDecision,
  outcomeOf,
  timeLeft,
} from './approvals.ts';

const NOW = Date.parse('2026-12-03T10:00:00.000Z');
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const inHours = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString();

describe('approval queries', () => {
  it('refetch every 30 seconds and on window focus (spec "Bấm ở nơi khác")', () => {
    for (const options of [approvalCountQuery, approvalsQuery('to_me'), approvalQuery('a1')]) {
      expect(options.refetchInterval).toBe(APPROVAL_REFRESH_MS);
      expect(options.refetchOnWindowFocus).toBe(true);
    }
    expect(APPROVAL_REFRESH_MS).toBe(30_000);
  });

  it('share one cache prefix so a decision refreshes every view', () => {
    expect(approvalsQuery('done').queryKey[0]).toBe('approvals');
    expect(approvalCountQuery.queryKey[0]).toBe('approvals');
    expect(approvalQuery('x').queryKey).toEqual(['approvals', 'detail', 'x']);
  });
});

describe('timeLeft', () => {
  it('splits days, hours and minutes', () => {
    expect(timeLeft(inHours(44.5), NOW)).toEqual({
      days: 1,
      hours: 20,
      minutes: 30,
      expired: false,
    });
  });

  it('is expired once the deadline passed', () => {
    expect(timeLeft(hoursAgo(1), NOW).expired).toBe(true);
  });
});

describe('clockPercent', () => {
  it('is the share of 72 hours waited, clamped', () => {
    expect(clockPercent(hoursAgo(24), NOW)).toBeCloseTo(33.3, 1);
    expect(clockPercent(hoursAgo(100), NOW)).toBe(100);
    expect(clockPercent(inHours(1), NOW)).toBe(0);
  });
});

describe('editedFields', () => {
  const original = { to: 'a@b.vn', subject: 'Chào', body: 'Nội dung', amountVnd: 1000 };

  it('keeps only editable fields that changed', () => {
    expect(
      editedFields(original, { ...original, subject: 'Chào anh', amountVnd: 1000, to: 'x@y.vn' }, [
        'subject',
        'body',
        'amountVnd',
      ]),
    ).toEqual({ subject: 'Chào anh' });
  });

  it('is empty when nothing changed', () => {
    expect(editedFields(original, { ...original }, ['subject', 'body'])).toEqual({});
  });
});

describe('outcomeOf', () => {
  it('tells an edited approval from a plain one', () => {
    expect(outcomeOf({ status: 'done', edited: true })).toBe('edited');
    expect(outcomeOf({ status: 'approved', edited: false })).toBe('approved');
    expect(outcomeOf({ status: 'executing', edited: false })).toBe('approved');
  });

  it('passes the other states through', () => {
    expect(outcomeOf({ status: 'rejected', edited: false })).toBe('rejected');
    expect(outcomeOf({ status: 'expired', edited: false })).toBe('expired');
    expect(outcomeOf({ status: 'failed', edited: true })).toBe('failed');
  });
});

const group = (overrides: Partial<ApprovalGroup> = {}): ApprovalGroup => ({
  approver: { kind: 'manager' },
  reasons: [{ kind: 'probation' }],
  decision: null,
  decidedBy: null,
  decidedAt: null,
  via: null,
  ...overrides,
});

describe('myDecision', () => {
  it('finds the group the viewer decided', () => {
    const mine = group({
      decision: 'approved',
      decidedBy: { id: 'm1', name: 'Lan' },
      decidedAt: hoursAgo(1),
      via: 'telegram',
    });
    expect(myDecision([group(), mine], 'm1')).toBe(mine);
    expect(myDecision([group(), mine], 'm2')).toBeNull();
    expect(myDecision([mine], null)).toBeNull();
  });
});

describe('groupReasons', () => {
  it('keeps well-formed reasons only', () => {
    const rule = {
      kind: 'rule',
      ruleId: 'r1',
      condition: { kind: 'amount_gt', gtVnd: 5 },
      mandatory: false,
    };
    expect(
      groupReasons(group({ reasons: [{ kind: 'probation' }, rule, { kind: 'x' }, 3] })),
    ).toEqual([{ kind: 'probation' }, rule]);
    expect(groupReasons(group({ reasons: null }))).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { can } from '../access/permissions.ts';
import { canViewReview, checkApproval, quickApprove, type ScriptConditions } from './decision.ts';
import type { Finding } from './rules.ts';

const f = (id: string, severity: Finding['severity']): Finding => ({
  id,
  ruleId: 'pii',
  severity,
  scope: 'worker',
});
const findings = [f('a', 'high'), f('b', 'medium'), f('c', 'low')];
const base = { findings, scanRevision: 1, sentScanRevision: 1, viewed: true } as const;

describe('checkApproval (design D6)', () => {
  it('low / medium approve in one step', () => {
    expect(checkApproval({ ...base, risk: 'medium', viewed: false })).toMatchObject({
      ok: true,
      mode: 'quick',
      finalRisk: 'medium',
    });
  });

  it('high with everything → full, keeps only known acknowledgements', () => {
    expect(
      checkApproval({
        ...base,
        risk: 'high',
        note: 'Đã kiểm tra với chị Lan',
        acknowledged: ['a', 'b', 'x'],
      }),
    ).toEqual({ ok: true, mode: 'full', finalRisk: 'high', acknowledged: ['a', 'b'] });
  });

  it.each([
    [{ viewed: false }, ['viewed'], []],
    [{ acknowledged: ['a'] }, ['acknowledgements'], ['b']],
    [{ note: 'ngắn' }, ['note'], []],
    [
      { viewed: false, acknowledged: [], note: '' },
      ['viewed', 'acknowledgements', 'note'],
      ['a', 'b'],
    ],
  ] as const)('high missing %j → %j', (patch, missing, unacknowledged) => {
    expect(
      checkApproval({
        ...base,
        risk: 'high',
        note: 'Ghi chú đủ dài rồi',
        acknowledged: ['a', 'b'],
        ...patch,
      }),
    ).toEqual({ ok: false, code: 'full_review_required', missing, unacknowledged });
  });

  it('only a note on high → refused (no quick approve by API)', () => {
    expect(checkApproval({ ...base, risk: 'high', note: 'Duyệt cho nhanh nhé' })).toMatchObject({
      ok: false,
      code: 'full_review_required',
    });
  });

  it('raising a medium review to high needs a full review', () => {
    expect(checkApproval({ ...base, risk: 'medium', sentRisk: 'high' })).toMatchObject({
      ok: false,
      code: 'full_review_required',
    });
  });

  it('risk below the floor, stale revision, not scanned', () => {
    expect(checkApproval({ ...base, risk: 'high', sentRisk: 'medium' })).toEqual({
      ok: false,
      code: 'risk_below_floor',
    });
    expect(checkApproval({ ...base, risk: 'low', sentScanRevision: 0 })).toEqual({
      ok: false,
      code: 'review_changed',
    });
    expect(checkApproval({ ...base, risk: 'low', findings: null })).toEqual({
      ok: false,
      code: 'scan_required',
    });
  });

  it('quickApprove is false only for high', () => {
    expect([quickApprove('low'), quickApprove('medium'), quickApprove('high')]).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe('checkApproval with script conditions (add-skill-scripts D7)', () => {
  const files = ['scripts/a.py', 'scripts/b.py'];
  const full = {
    ...base,
    findings: [],
    risk: 'high' as const,
    note: 'Đã đọc script và chạy thử với file mẫu.',
  };
  const script = (over: Partial<ScriptConditions> = {}): ScriptConditions => ({
    required: true,
    files,
    viewedByApprover: files,
    succeededTrial: true,
    ...over,
  });

  it('one unopened file → scripts_viewed with its name', () => {
    expect(
      checkApproval({ ...full, script: script({ viewedByApprover: ['scripts/a.py'] }) }),
    ).toMatchObject({
      ok: false,
      code: 'full_review_required',
      missing: ['scripts_viewed'],
      unviewedScripts: ['scripts/b.py'],
    });
  });

  it('no succeeded trial at the current scan → trial_run', () => {
    expect(checkApproval({ ...full, script: script({ succeededTrial: false }) })).toMatchObject({
      ok: false,
      missing: ['trial_run'],
    });
  });

  it('never quick, even when the review risk is medium', () => {
    expect(
      checkApproval({ ...full, risk: 'medium', note: undefined, script: script() }),
    ).toMatchObject({ ok: false, missing: ['note'] });
  });

  it('everything done → full approval', () => {
    expect(checkApproval({ ...full, script: script() })).toMatchObject({ ok: true, mode: 'full' });
  });

  it('required = false keeps the old rules', () => {
    expect(
      checkApproval({
        ...base,
        risk: 'low',
        viewed: false,
        script: script({ required: false, succeededTrial: false }),
      }),
    ).toMatchObject({ ok: true, mode: 'quick' });
  });
});

describe('canViewReview (spec reviews "Ai xem Review")', () => {
  const worker = {
    kind: 'promotion',
    workerDepartmentId: 'sales',
    requestedByMemberId: 'm1',
  } as const;
  const version = {
    kind: 'skill_version',
    workerDepartmentId: null,
    requestedByMemberId: 'm2',
  } as const;
  const manager = { role: 'manager', memberId: 'm2', departmentId: 'sales' } as const;
  const otherManager = { role: 'manager', memberId: 'm3', departmentId: 'accounting' } as const;
  const member = { role: 'member', memberId: 'm2', departmentId: 'sales' } as const;

  it('owner / admin see everything', () => {
    expect(canViewReview({ role: 'admin', memberId: 'x', departmentId: null }, worker)).toBe(true);
  });
  it('manager: own department workers and versions they sent', () => {
    expect(canViewReview(manager, worker)).toBe(true);
    expect(canViewReview(otherManager, worker)).toBe(false);
    expect(canViewReview(manager, version)).toBe(true);
    expect(canViewReview(otherManager, version)).toBe(false);
  });
  it('member: only versions they sent', () => {
    expect(canViewReview(member, worker)).toBe(false);
    expect(canViewReview(member, version)).toBe(true);
  });
  it('review.decide / alert.resolve follow the matrix', () => {
    expect([can('owner', 'review.decide'), can('manager', 'review.decide')]).toEqual([
      'all',
      false,
    ]);
    expect([can('manager', 'alert.resolve'), can('member', 'alert.resolve')]).toEqual([
      'own-department',
      false,
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  approvalRate,
  budgetBarTone,
  estimateLabel,
  filterByBudget,
  hoursSaved,
  isEmptyMonth,
  monthChange,
  type PayrollTotals,
  type PayrollWorkerRow,
  parseEstimateMinutes,
  payrollMonths,
  pickMonth,
  previousMonth,
  type WorkerEstimateEntry,
} from './payroll.ts';

const row = (overrides: Partial<PayrollWorkerRow>): PayrollWorkerRow => ({
  workerId: 'w',
  name: 'Huy',
  status: 'active',
  avatarColor: 0,
  departmentId: 'd',
  departmentName: 'Kinh doanh',
  chargeMicroVnd: '0',
  chargeVnd: 0,
  monthlyBudgetVnd: 800_000,
  budgetPercent: 0,
  budgetLevel: 'normal',
  hasEstimate: true,
  succeeded: 0,
  failedOrStopped: 0,
  succeededWithApproval: 0,
  estimatedMinutes: 0,
  ...overrides,
});

const entry = (overrides: Partial<WorkerEstimateEntry>): WorkerEstimateEntry => ({
  workerId: 'w',
  name: 'Minh',
  departmentId: 'd',
  canEdit: true,
  defaultMinutes: null,
  otherTasks: 0,
  skills: [],
  keptSkills: [],
  ...overrides,
});

const skill = (title: string, minutes: number | null) => ({
  skillId: title,
  name: title,
  title,
  minutes,
  tasks: 3,
});

describe('payrollMonths', () => {
  it('this Vietnam month and the 11 before it, switching at 0h on the 1st Vietnam time', () => {
    const before = payrollMonths(new Date('2026-11-30T23:59:00+07:00'));
    expect(before[0]).toBe('2026-11');
    expect(before).toHaveLength(12);
    expect(before.at(-1)).toBe('2025-12');
    // 17:00 UTC on 30/11 is already 1/12 in Vietnam.
    const after = payrollMonths(new Date('2026-11-30T17:00:00Z'));
    expect(after[0]).toBe('2026-12');
    expect(after.at(-1)).toBe('2026-01');
  });

  it('a month out of range falls back to the current one; the oldest has no previous', () => {
    const months = payrollMonths(new Date('2026-12-08T10:00:00+07:00'));
    expect(pickMonth('2020-01', months)).toBe('2026-12');
    expect(pickMonth(undefined, months)).toBe('2026-12');
    expect(pickMonth('2026-11', months)).toBe('2026-11');
    expect(previousMonth('2026-12', months)).toBe('2026-11');
    expect(previousMonth('2026-01', months)).toBeNull();
  });
});

describe('monthChange', () => {
  it('+12% against last month; none when last month cost 0đ or is unknown', () => {
    expect(monthChange(1_542_300, 1_377_000)).toBe(12);
    expect(monthChange(100, 0)).toBeNull();
    expect(monthChange(100, null)).toBeNull();
  });
});

describe('estimateLabel', () => {
  it('only the default: "N phút / việc"', () => {
    expect(estimateLabel(true, entry({ defaultMinutes: 10 }))).toEqual({
      kind: 'default',
      minutes: 10,
    });
  });

  it('two skills with minutes: "Theo 2 kỹ năng"', () => {
    const minh = entry({
      defaultMinutes: 10,
      skills: [skill('Lập báo giá', 20), skill('Tra tồn kho', 8), skill('Chưa nhập', null)],
    });
    expect(estimateLabel(true, minh)).toEqual({ kind: 'skills', count: 2 });
  });

  it('one skill and no default: its minutes and title', () => {
    expect(estimateLabel(true, entry({ skills: [skill('Đối chiếu công nợ', 15)] }))).toEqual({
      kind: 'skill',
      minutes: 15,
      title: 'Đối chiếu công nợ',
    });
  });

  it('no estimate per the payroll wins; estimates not loaded yet → no label', () => {
    expect(estimateLabel(false, entry({ defaultMinutes: 10 }))).toEqual({ kind: 'none' });
    expect(estimateLabel(true, undefined)).toBeNull();
  });
});

describe('approvalRate and hoursSaved', () => {
  it('rounds down; 0 Tasks → null', () => {
    expect(approvalRate({ succeeded: 164, succeededWithApproval: 25 })).toBe(15);
    expect(approvalRate({ succeeded: 0, succeededWithApproval: 0 })).toBeNull();
  });

  it('1.640 minutes → ~27,3 giờ ≈ 3,4 ngày công', () => {
    expect(hoursSaved(1_640)).toEqual({ hours: '27,3', days: '3,4' });
    expect(hoursSaved(0)).toEqual({ hours: '0,0', days: '0,0' });
  });
});

describe('parseEstimateMinutes', () => {
  it.each([
    ['', { ok: true, value: null }],
    ['  ', { ok: true, value: null }],
    ['12', { ok: true, value: 12 }],
    ['480', { ok: true, value: 480 }],
    ['0', { ok: false }],
    ['481', { ok: false }],
    ['600', { ok: false }],
    ['1,5', { ok: false }],
    ['-3', { ok: false }],
  ])('%j → %j', (text, expected) => {
    expect(parseEstimateMinutes(text)).toEqual(expected);
  });
});

describe('budget', () => {
  it('a 0đ budget is "not set", never exhausted; the API level otherwise', () => {
    expect(budgetBarTone(row({ monthlyBudgetVnd: 0, budgetLevel: 'exhausted' }))).toBe('unset');
    expect(budgetBarTone(row({ budgetLevel: 'warning' }))).toBe('warning');
    expect(budgetBarTone(row({ budgetLevel: 'exhausted' }))).toBe('exhausted');
  });

  it('"≥ 80%" keeps warning and exhausted rows; "đã hết" only exhausted', () => {
    const rows = [
      row({ name: 'Minh' }),
      row({ name: 'An', budgetLevel: 'warning' }),
      row({ name: 'Huy', budgetLevel: 'exhausted' }),
      row({ name: 'Vy', monthlyBudgetVnd: 0, budgetLevel: 'exhausted' }),
    ];
    expect(filterByBudget(rows, 'warning').map((r) => r.name)).toEqual(['An', 'Huy']);
    expect(filterByBudget(rows, 'exhausted').map((r) => r.name)).toEqual(['Huy']);
    expect(filterByBudget(rows, 'all')).toHaveLength(4);
  });
});

describe('isEmptyMonth', () => {
  const totals = (overrides: Partial<PayrollTotals>): { totals: PayrollTotals } => ({
    totals: {
      succeeded: 0,
      failedOrStopped: 0,
      succeededWithApproval: 0,
      estimatedMinutes: 0,
      chargeMicroVnd: '0',
      chargeVnd: 0,
      monthlyBudgetVnd: 800_000,
      warningWorkers: 0,
      exhaustedWorkers: 0,
      ...overrides,
    },
  });

  it('no work and no cost → empty; a failed Task or any micro đồng → not empty', () => {
    expect(isEmptyMonth(totals({}))).toBe(true);
    expect(isEmptyMonth(totals({ failedOrStopped: 1 }))).toBe(false);
    expect(isEmptyMonth(totals({ chargeMicroVnd: '400000' }))).toBe(false);
  });
});

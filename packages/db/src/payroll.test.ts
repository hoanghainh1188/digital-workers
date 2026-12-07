import { describe, expect, it } from 'vitest';
import { budgetLevel, floorMicroVnd } from './payroll.ts';

describe('payroll money and budget level (spec payroll)', () => {
  it('rounds micro-VNĐ down to đồng', () => {
    expect(floorMicroVnd(268_900_999_999n)).toBe(268_900);
    expect(floorMicroVnd(999_999n)).toBe(0);
  });

  it.each([
    [239_999, 300_000, 'normal'],
    [240_000, 300_000, 'warning'],
    [268_900, 300_000, 'warning'],
    [800_000, 800_000, 'exhausted'],
    [0, 0, 'exhausted'],
  ] as const)('%i / %i → %s', (spend, budget, level) => {
    expect(budgetLevel(spend, budget)).toBe(level);
  });
});

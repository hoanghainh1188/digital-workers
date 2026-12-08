import type { BudgetTone } from '@/lib/payroll';

const fill: Record<BudgetTone, string> = {
  unset: 'bg-muted-foreground/40',
  normal: 'bg-primary',
  warning: 'bg-warning',
  exhausted: 'bg-destructive',
};

/** Spend bar (payroll.html .meter). Decorative: the percent is always written next to it. */
export function BudgetMeter({ percent, tone }: { percent: number | null; tone: BudgetTone }) {
  const width = tone === 'unset' ? 0 : Math.min(100, Math.max(0, percent ?? 0));
  return (
    <span aria-hidden="true" className="block h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <span
        className={`block h-full origin-left rounded-full ${fill[tone]}`}
        style={{ transform: `scaleX(${width / 100})` }}
      />
    </span>
  );
}

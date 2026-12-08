import { t, tf } from '@/i18n/t';
import { formatVnd } from '@/lib/money';
import {
  approvalRate,
  costPerTask,
  hoursSaved,
  monthChange,
  monthNumber,
  type PayrollTotals,
} from '@/lib/payroll';
import { card, formatCount, monthText } from './format.ts';

interface PayrollKpisProps {
  month: string;
  totals: PayrollTotals;
  workerCount: number;
  /** Previous month's cost of the same scope; absent when it cannot be compared (D2). */
  previous?: { month: string; chargeVnd: number } | null;
}

/** Four summary cards (payroll.html .kpis): cost, tasks, approval rate, estimated hours. */
export function PayrollKpis({ month, totals, workerCount, previous }: PayrollKpisProps) {
  const change = previous ? monthChange(totals.chargeVnd, previous.chargeVnd) : null;
  const budgetPercent =
    totals.monthlyBudgetVnd > 0
      ? Math.floor((totals.chargeVnd * 100) / totals.monthlyBudgetVnd)
      : null;
  const average = costPerTask(totals.chargeVnd, totals.succeeded);
  const rate = approvalRate(totals);
  const saved = hoursSaved(totals.estimatedMinutes);

  return (
    <section
      aria-label={tf('payroll.kpis.label', { month: monthText(month) })}
      className="mb-5 grid grid-cols-4 gap-4 max-[1023px]:grid-cols-2 max-[639px]:grid-cols-1"
    >
      <Kpi
        label={tf('payroll.kpi.cost', { month: monthNumber(month) })}
        value={formatVnd(totals.chargeVnd)}
        trend={
          previous && change !== null ? <Trend change={change} month={previous.month} /> : null
        }
        sub={
          budgetPercent === null
            ? tf('payroll.kpi.costSubNoBudget', { count: workerCount })
            : tf('payroll.kpi.costSub', {
                budget: formatVnd(totals.monthlyBudgetVnd),
                percent: budgetPercent,
                count: workerCount,
              })
        }
      />
      <Kpi
        label={t('payroll.kpi.tasks')}
        value={tf('payroll.kpi.tasksValue', { count: formatCount(totals.succeeded) })}
        sub={
          average === null
            ? tf('payroll.kpi.tasksSubNone', { failed: formatCount(totals.failedOrStopped) })
            : tf('payroll.kpi.tasksSub', {
                average: formatVnd(average),
                failed: formatCount(totals.failedOrStopped),
              })
        }
      />
      <Kpi
        label={t('payroll.kpi.approval')}
        value={rate === null ? '—' : `${rate}%`}
        sub={tf('payroll.kpi.approvalSub', {
          with: formatCount(totals.succeededWithApproval),
          total: formatCount(totals.succeeded),
        })}
      />
      <Kpi
        label={t('payroll.kpi.hours')}
        value={tf('payroll.kpi.hoursValue', { hours: saved.hours })}
        badge={t('payroll.estimated')}
        sub={tf('payroll.kpi.hoursSub', { days: saved.days })}
      />
    </section>
  );
}

function Trend({ change, month }: { change: number; month: string }) {
  const number = monthNumber(month);
  if (change === 0) {
    return (
      <span className="text-xs text-muted-foreground">
        {tf('payroll.kpi.costSame', { month: number })}
      </span>
    );
  }
  const up = change > 0;
  return (
    <span
      className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-semibold ${
        up ? 'bg-warning-soft text-warning-ink' : 'bg-success-soft text-success-ink'
      }`}
    >
      {tf(up ? 'payroll.kpi.costUp' : 'payroll.kpi.costDown', {
        percent: Math.abs(change),
        month: number,
      })}
    </span>
  );
}

function Kpi({
  label,
  value,
  sub,
  trend,
  badge,
}: {
  label: string;
  value: string;
  sub: string;
  trend?: React.ReactNode;
  badge?: string;
}) {
  return (
    <article className={`${card} grid content-start gap-1.5 p-5`}>
      <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
        {label}
        {badge ? (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-semibold tracking-[0.02em] uppercase">
            {badge}
          </span>
        ) : null}
      </h2>
      <p className="text-[length:var(--text-kpi,1.75rem)] leading-tight font-bold tracking-[-0.02em] tabular-nums">
        {value}
      </p>
      {trend ? <p>{trend}</p> : null}
      <p className="text-[13px] text-muted-foreground">{sub}</p>
    </article>
  );
}

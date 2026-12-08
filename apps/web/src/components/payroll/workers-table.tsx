import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { WorkerAvatar, WorkerStatusBadge } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import { formatVnd } from '@/lib/money';
import {
  approvalRate,
  budgetBarTone,
  estimateLabel,
  hoursSaved,
  type Overhead,
  type PayrollTotals,
  type PayrollWorkerRow,
  type WorkerEstimateEntry,
} from '@/lib/payroll';
import { BudgetMeter } from './budget-meter.tsx';
import { estimateText, formatCount, monthText } from './format.ts';

const th = 'px-4 py-3 text-left text-xs font-semibold tracking-[0.02em] text-muted-foreground';
const td = 'px-4 py-3.5 align-top';
/** First column stays put while the table scrolls sideways (D8). */
const sticky = 'sticky left-0 z-[1]';
/** Opaque tints, so the sticky first cell matches the rest of its row (D8). */
const headFill = 'bg-[color-mix(in_oklch,var(--muted)_40%,var(--card))]';
const overheadFill = 'bg-[color-mix(in_oklch,var(--muted)_30%,var(--card))]';
const sub = 'mt-0.5 text-xs text-muted-foreground';

interface WorkersTableProps {
  month: string;
  rows: readonly PayrollWorkerRow[];
  /** Only on the company scope, and only when the budget filter is off. */
  overhead: Overhead | null;
  totals: PayrollTotals;
  /** "Tổng cộng (N nhân viên số + chi phí chung)" or "Tổng Phòng X (N nhân viên số)". */
  totalLabel: string;
  estimates: ReadonlyMap<string, WorkerEstimateEntry>;
}

/** Bảng lương theo nhân viên số (payroll.html, table view "workers"). */
export function WorkersTable({
  month,
  rows,
  overhead,
  totals,
  totalLabel,
  estimates,
}: WorkersTableProps) {
  const totalRate = approvalRate(totals);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[960px] border-collapse text-sm">
        <caption className="sr-only">
          {tf('payroll.table.workers', { month: monthText(month) })}
        </caption>
        <thead className={`border-b ${headFill}`}>
          <tr>
            <th scope="col" className={`${th} ${sticky} ${headFill}`}>
              {t('payroll.col.worker')}
            </th>
            <th scope="col" className={th}>
              {t('payroll.col.budget')}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t('payroll.col.tasks')}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t('payroll.col.approval')}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {t('payroll.col.hours')}{' '}
              <span className="font-normal">{t('payroll.col.hoursNote')}</span>
            </th>
            <th scope="col" className={th}>
              <span className="sr-only">{t('payroll.col.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <WorkerRow key={row.workerId} row={row} estimate={estimates.get(row.workerId)} />
          ))}
          {overhead ? (
            <tr className={`border-t ${overheadFill}`}>
              <th scope="row" className={`${td} ${sticky} ${overheadFill} text-left font-normal`}>
                <span className="font-semibold">{t('payroll.overhead')}</span>
                <p className={sub}>{t('payroll.overhead.sub')}</p>
              </th>
              <td className={td}>
                <span className="font-semibold tabular-nums">{formatVnd(overhead.chargeVnd)}</span>
                <p className={sub}>{t('payroll.overhead.outside')}</p>
              </td>
              <td className={`${td} text-right text-muted-foreground`}>—</td>
              <td className={`${td} text-right text-muted-foreground`}>—</td>
              <td className={`${td} text-right text-muted-foreground`}>—</td>
              <td className={td} />
            </tr>
          ) : null}
        </tbody>
        <tfoot className="border-t-2 font-semibold">
          <tr>
            <th scope="row" className={`${td} ${sticky} bg-card text-left`}>
              {totalLabel}
            </th>
            <td className={`${td} tabular-nums`}>
              {formatVnd(totals.chargeVnd)}
              {totals.monthlyBudgetVnd > 0 ? (
                <span className="font-normal text-muted-foreground">
                  {' '}
                  {tf('payroll.row.ofBudget', { budget: formatVnd(totals.monthlyBudgetVnd) })}
                </span>
              ) : null}
            </td>
            <td className={`${td} text-right tabular-nums`}>
              {tf('payroll.total.tasks', { count: formatCount(totals.succeeded) })}
            </td>
            <td className={`${td} text-right tabular-nums`}>
              {totalRate === null ? '—' : `${totalRate}%`}
            </td>
            <td className={`${td} text-right tabular-nums`}>
              {tf('payroll.row.hours', { hours: hoursSaved(totals.estimatedMinutes).hours })}
            </td>
            <td className={td} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function WorkerRow({ row, estimate }: { row: PayrollWorkerRow; estimate?: WorkerEstimateEntry }) {
  const tone = budgetBarTone(row);
  const rate = approvalRate(row);
  const label = estimateLabel(row.hasEstimate, estimate);
  return (
    <tr className="group border-t transition-colors hover:bg-muted/30">
      <th
        scope="row"
        className={`${td} ${sticky} bg-card text-left font-normal transition-colors group-hover:bg-[color-mix(in_oklch,var(--muted)_30%,var(--card))]`}
      >
        <span className="flex items-start gap-3">
          <WorkerAvatar name={row.name} color={row.avatarColor} size="sm" />
          <span className="min-w-0">
            <span className="block font-semibold">
              <bdi>{row.name}</bdi>
            </span>
            <span className={`${sub} flex flex-wrap items-center gap-2`}>
              <bdi>{row.departmentName}</bdi>
              <WorkerStatusBadge status={row.status} />
            </span>
          </span>
        </span>
      </th>
      <td className={`${td} min-w-[220px]`}>
        <span className="tabular-nums">
          <span className="font-semibold">{formatVnd(row.chargeVnd)}</span>
          {tone === 'unset' ? null : (
            <span className="text-muted-foreground">
              {' '}
              {tf('payroll.row.ofBudget', { budget: formatVnd(row.monthlyBudgetVnd) })}
            </span>
          )}
        </span>
        <span className="mt-1.5 block">
          <BudgetMeter percent={row.budgetPercent} tone={tone} />
        </span>
        <BudgetNote row={row} />
      </td>
      <td className={`${td} text-right tabular-nums`}>
        {formatCount(row.succeeded)}
        {row.failedOrStopped > 0 ? (
          <p className={`${sub} whitespace-nowrap text-destructive-ink`}>
            {tf('payroll.row.failed', { count: formatCount(row.failedOrStopped) })}
          </p>
        ) : null}
      </td>
      <td className={`${td} text-right tabular-nums`}>
        {rate === null ? '—' : `${rate}%`}
        <p className={sub}>
          {tf('payroll.row.approvalOf', {
            with: formatCount(row.succeededWithApproval),
            total: formatCount(row.succeeded),
          })}
        </p>
      </td>
      <td className={`${td} text-right tabular-nums`}>
        {tf('payroll.row.hours', { hours: hoursSaved(row.estimatedMinutes).hours })}
        {label ? <p className={sub}>{estimateText(label)}</p> : null}
      </td>
      <td className={`${td} text-right`}>
        <Button asChild variant="outline" className="h-8 px-3">
          <Link
            to="/workers/$id"
            params={{ id: row.workerId }}
            aria-label={tf('payroll.row.profileOf', { name: row.name })}
          >
            {t('payroll.row.profile')}
          </Link>
        </Button>
      </td>
    </tr>
  );
}

function BudgetNote({ row }: { row: PayrollWorkerRow }) {
  const tone = budgetBarTone(row);
  const percent = row.budgetPercent ?? 0;
  if (tone === 'unset') return <p className={sub}>{t('payroll.row.noBudget')}</p>;
  if (tone === 'exhausted') {
    return (
      <p className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs">
        <span className="font-semibold text-destructive-ink">
          {tf('payroll.row.exhausted', { percent })}
        </span>
        <span className="text-muted-foreground">{t('payroll.row.exhaustedNote')}</span>
      </p>
    );
  }
  const left = formatVnd(Math.max(0, row.monthlyBudgetVnd - row.chargeVnd));
  return (
    <p className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs">
      <span
        className={tone === 'warning' ? 'font-semibold text-warning-ink' : 'text-muted-foreground'}
      >
        {tone === 'warning'
          ? tf('payroll.row.warning', { percent })
          : tf('payroll.row.percent', { percent })}
      </span>
      <span className="text-muted-foreground">{tf('payroll.row.left', { amount: left })}</span>
    </p>
  );
}

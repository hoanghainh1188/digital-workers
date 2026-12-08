import { StatusBadge } from '@/components/ui/badge';
import { t, tf } from '@/i18n/t';
import { formatVnd } from '@/lib/money';
import {
  approvalRate,
  type BudgetTone,
  hoursSaved,
  type PayrollByDepartment,
  type PayrollDepartmentRow,
} from '@/lib/payroll';
import { BudgetMeter } from './budget-meter.tsx';
import { formatCount, monthText } from './format.ts';

const th = 'px-4 py-3 text-left text-xs font-semibold tracking-[0.02em] text-muted-foreground';
const td = 'px-4 py-3.5 align-top';
const sticky = 'sticky left-0 z-[1]';
/** Opaque tints, so the sticky first cell matches the rest of its row (D8). */
const headFill = 'bg-[color-mix(in_oklch,var(--muted)_40%,var(--card))]';
const overheadFill = 'bg-[color-mix(in_oklch,var(--muted)_30%,var(--card))]';
const sub = 'mt-0.5 text-xs text-muted-foreground';

/** Share of the company's cost, in whole percent; "< 1%" below one (payroll.html). */
function shareText(permille: number | null): string {
  if (permille === null) return '';
  if (permille > 0 && permille < 10) return t('payroll.dept.shareSmall');
  return tf('payroll.dept.share', { percent: Math.round(permille / 10) });
}

function departmentTone(row: PayrollDepartmentRow): { tone: BudgetTone; percent: number | null } {
  if (row.monthlyBudgetVnd <= 0) return { tone: 'unset', percent: null };
  const percent = Math.floor((row.chargeVnd * 100) / row.monthlyBudgetVnd);
  const tone = percent >= 100 ? 'exhausted' : percent >= 80 ? 'warning' : 'normal';
  return { tone, percent };
}

/** Bảng lương theo phòng ban (Owner / Admin only, payroll.html view "departments"). */
export function DepartmentsTable({ data }: { data: PayrollByDepartment }) {
  const { totals, overhead } = data;
  const totalRate = approvalRate(totals);
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[960px] border-collapse text-sm">
        <caption className="sr-only">
          {tf('payroll.table.departments', { month: monthText(data.month) })}
        </caption>
        <thead className={`border-b ${headFill}`}>
          <tr>
            <th scope="col" className={`${th} ${sticky} ${headFill}`}>
              {t('payroll.col.department')}
            </th>
            <th scope="col" className={th}>
              {t('payroll.col.share')}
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
              {t('payroll.col.alerts')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.departments.map((row) => (
            <DepartmentRow key={row.departmentId} row={row} />
          ))}
          <tr className={`border-t ${overheadFill}`}>
            <th scope="row" className={`${td} ${sticky} ${overheadFill} text-left font-normal`}>
              <span className="font-semibold">{t('payroll.overhead')}</span>
              <p className={sub}>{t('payroll.overhead.short')}</p>
            </th>
            <td className={`${td} tabular-nums`}>
              <span className="font-semibold">{formatVnd(overhead.chargeVnd)}</span>
            </td>
            <td className={`${td} text-muted-foreground`}>{t('payroll.overhead.outside')}</td>
            <td className={`${td} text-right text-muted-foreground`}>—</td>
            <td className={`${td} text-right text-muted-foreground`}>—</td>
            <td className={`${td} text-right text-muted-foreground`}>—</td>
            <td className={td} />
          </tr>
        </tbody>
        <tfoot className="border-t-2 font-semibold">
          <tr>
            <th scope="row" className={`${td} ${sticky} bg-card text-left`}>
              {t('payroll.total.companyAll')}
            </th>
            <td className={`${td} tabular-nums`}>{formatVnd(totals.chargeVnd)}</td>
            <td className={`${td} tabular-nums`}>
              {totals.monthlyBudgetVnd > 0
                ? tf('payroll.row.ofBudget', { budget: formatVnd(totals.monthlyBudgetVnd) })
                : null}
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

function DepartmentRow({ row }: { row: PayrollDepartmentRow }) {
  const rate = approvalRate(row);
  const saved = hoursSaved(row.estimatedMinutes);
  const budget = departmentTone(row);
  return (
    <tr className="group border-t transition-colors hover:bg-muted/30">
      <th
        scope="row"
        className={`${td} ${sticky} bg-card text-left font-normal transition-colors group-hover:bg-[color-mix(in_oklch,var(--muted)_30%,var(--card))]`}
      >
        <span className="block font-semibold">
          <bdi>{row.departmentName}</bdi>
        </span>
        <p className={sub}>
          {row.head ? (
            <>
              {tf('payroll.dept.head', { name: '' }).trimEnd()} <bdi>{row.head.name}</bdi>
            </>
          ) : (
            t('payroll.dept.noHead')
          )}
          {' · '}
          {tf('payroll.dept.workers', { count: row.workerCount })}
        </p>
      </th>
      <td className={`${td} tabular-nums`}>
        <span className="font-semibold">{formatVnd(row.chargeVnd)}</span>
        <p className={sub}>{shareText(row.sharePermille)}</p>
      </td>
      <td className={`${td} min-w-[200px]`}>
        {budget.tone === 'unset' ? (
          <p className={sub}>{t('payroll.row.noBudget')}</p>
        ) : (
          <>
            <BudgetMeter percent={budget.percent} tone={budget.tone} />
            <p className={sub}>
              {tf('payroll.dept.ofBudget', {
                percent: budget.percent ?? 0,
                budget: formatVnd(row.monthlyBudgetVnd),
              })}
            </p>
          </>
        )}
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
        {tf('payroll.row.hours', { hours: saved.hours })}
        <p className={sub}>{tf('payroll.dept.days', { days: saved.days })}</p>
      </td>
      <td className={td}>
        <span className="flex flex-wrap gap-1.5">
          {row.exhaustedWorkers > 0 ? (
            <StatusBadge tone="danger">
              {tf('payroll.dept.exhausted', { count: row.exhaustedWorkers })}
            </StatusBadge>
          ) : null}
          {row.warningWorkers > 0 ? (
            <StatusBadge tone="warning">
              {tf('payroll.dept.warning', { count: row.warningWorkers })}
            </StatusBadge>
          ) : null}
          {row.exhaustedWorkers + row.warningWorkers === 0 ? (
            <StatusBadge tone="success">{t('payroll.dept.ok')}</StatusBadge>
          ) : null}
        </span>
      </td>
    </tr>
  );
}

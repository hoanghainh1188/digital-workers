import { Link } from '@tanstack/react-router';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { budgetBarTone, monthNumber, type PayrollWorkerRow } from '@/lib/payroll';

/** Workers at ≥ 80% or out of budget this month (payroll.html .alert-banner); hidden when none. */
export function BudgetBanner({
  month,
  workers,
}: {
  month: string;
  workers: readonly PayrollWorkerRow[];
}) {
  const flagged = workers.filter((row) => {
    const tone = budgetBarTone(row);
    return tone === 'warning' || tone === 'exhausted';
  });
  if (flagged.length === 0) return null;
  return (
    <Callout tone="warning" className="mb-5">
      <p className="font-semibold">
        {tf('payroll.banner.title', { count: flagged.length, month: monthNumber(month) })}
      </p>
      <ul className="mt-1 grid gap-0.5">
        {flagged.map((row) => (
          <li key={row.workerId}>
            <Link
              to="/workers/$id"
              params={{ id: row.workerId }}
              className="font-semibold underline underline-offset-2"
            >
              <bdi>{row.name}</bdi>
            </Link>{' '}
            {tf(
              budgetBarTone(row) === 'exhausted'
                ? 'payroll.banner.exhausted'
                : 'payroll.banner.warning',
              {
                percent: row.budgetPercent ?? 0,
              },
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1">{t('payroll.banner.hint')}</p>
    </Callout>
  );
}

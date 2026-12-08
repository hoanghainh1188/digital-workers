import { Link } from '@tanstack/react-router';
import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import type { PayrollTab } from '@/lib/payroll';
import { monthText } from './format.ts';

/** Title, scope sentence, month picker and "Định mức giờ công" (payroll.html .page-head). */
export function PayrollHeader({
  lead,
  months,
  month,
  onMonth,
  onEstimates,
}: {
  lead: string;
  months: readonly string[];
  month: string;
  onMonth: (month: string) => void;
  /** Absent when the viewer may edit no worker's estimate, or on the report tab. */
  onEstimates?: () => void;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <p className="mb-1.5 text-xs font-semibold tracking-[0.06em] text-primary-ink uppercase">
          {t('payroll.eyebrow')}
        </p>
        <h1 className="text-[length:var(--text-title)] leading-tight font-bold tracking-[-0.02em]">
          {t('payroll.title')}
        </h1>
        <p className="mt-1.5 max-w-[64ch] text-muted-foreground">{lead}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('payroll.month.label')}
          className="h-10 w-auto text-sm"
          value={month}
          onChange={(event) => onMonth(event.target.value)}
        >
          {months.map((value) => (
            <option key={value} value={value}>
              {tf('payroll.month.option', { month: monthText(value) })}
            </option>
          ))}
        </Select>
        {onEstimates ? (
          <Button type="button" variant="outline" className="h-10" onClick={onEstimates}>
            <Clock aria-hidden="true" />
            {t('payroll.estimates.open')}
          </Button>
        ) : null}
      </div>
    </header>
  );
}

/** "Bảng lương tháng" / "Báo cáo sáng": links that keep the month on the URL. */
export function PayrollTabs({
  tab,
  month,
  reportOn,
}: {
  tab: PayrollTab;
  month: string;
  reportOn: boolean;
}) {
  const item = (value: PayrollTab) =>
    `-mb-px inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap no-underline transition-colors ${
      value === tab
        ? 'border-primary text-foreground'
        : 'border-transparent text-muted-foreground hover:text-foreground'
    }`;
  return (
    <nav aria-label={t('payroll.tabs.label')} className="mb-5 flex gap-1 overflow-x-auto border-b">
      <Link
        to="/payroll"
        search={{ month, tab: 'payroll' }}
        aria-current={tab === 'payroll' ? 'page' : undefined}
        className={item('payroll')}
      >
        {t('payroll.tab.payroll')}
      </Link>
      <Link
        to="/payroll"
        search={{ month, tab: 'report' }}
        aria-current={tab === 'report' ? 'page' : undefined}
        className={item('report')}
      >
        {t('payroll.tab.report')}
        {reportOn ? (
          <span className="size-2 rounded-full bg-success" title={t('payroll.tab.reportOn')}>
            <span className="sr-only">{t('payroll.tab.reportOn')}</span>
          </span>
        ) : null}
      </Link>
    </nav>
  );
}

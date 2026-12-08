import { can } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { BudgetBanner } from '@/components/payroll/budget-banner';
import { DepartmentsTable } from '@/components/payroll/departments-table';
import { EstimatesDialog } from '@/components/payroll/estimates-dialog';
import { card, departmentLabel, monthText } from '@/components/payroll/format';
import { PayrollHeader, PayrollTabs } from '@/components/payroll/header';
import { PayrollKpis } from '@/components/payroll/kpis';
import { ReportPreview } from '@/components/payroll/report-preview';
import { ReportRecipients } from '@/components/payroll/report-recipients';
import { ReportSettingsCard } from '@/components/payroll/report-settings';
import { WorkersTable } from '@/components/payroll/workers-table';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Select } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { myReportQuery, recipientChannel } from '@/lib/morning-report';
import { departmentsQuery } from '@/lib/org';
import {
  type BudgetFilter,
  filterByBudget,
  isEmptyMonth,
  multiplierLabel,
  type Payroll,
  type PayrollTab,
  type PayrollView,
  payrollDepartmentsQuery,
  payrollMonths,
  payrollQuery,
  pickMonth,
  previousMonth,
  timeEstimatesQuery,
  type WorkerEstimateEntry,
} from '@/lib/payroll';

export type PayrollSearch = {
  month?: string;
  tab?: PayrollTab;
  view?: PayrollView;
  department?: string;
  budget?: BudgetFilter;
};

type ReportRole = 'owner' | 'admin' | 'manager';

/**
 * Bảng lương (change add-payroll-ui, docs/design/screens/payroll.html). Owner / Admin see the
 * company; a Trưởng phòng sees their department only and never the department view (D1).
 */
export function PayrollPage({ me, search }: { me: SignedInMe; search: PayrollSearch }) {
  const navigate = useNavigate();
  const role = me.member.role;
  const companyWide = can(role, 'payroll.view') === 'all';
  const months = useMemo(() => payrollMonths(), []);
  const month = pickMonth(search.month, months);
  const tab = search.tab ?? 'payroll';
  const view: PayrollView = companyWide ? (search.view ?? 'workers') : 'workers';
  const departmentId = companyWide && view === 'workers' ? search.department : undefined;
  const budget = search.budget ?? 'all';
  const [estimatesOpen, setEstimatesOpen] = useState(false);

  const setSearch = (next: PayrollSearch) =>
    void navigate({ to: '/payroll', search: { ...search, ...next }, replace: true });

  const payroll = useQuery(payrollQuery(month, departmentId));
  const estimates = useQuery(timeEstimatesQuery(month));
  const departments = useQuery(departmentsQuery);
  const report = useQuery(myReportQuery);

  const scope = payroll.data?.scope;
  const ownDepartment =
    scope?.kind === 'department'
      ? departments.data?.departments.find((row) => row.id === scope.departmentId)?.name
      : undefined;
  const scopeLabel = departmentLabel(ownDepartment);
  const lead = companyWide
    ? t('payroll.lead.company')
    : tf('payroll.lead.department', { department: scopeLabel });
  const canEditSome = estimates.data?.workers.some((entry) => entry.canEdit) ?? false;

  return (
    <>
      <PayrollHeader
        lead={lead}
        months={months}
        month={month}
        onMonth={(next) => setSearch({ month: next })}
        onEstimates={tab === 'payroll' && canEditSome ? () => setEstimatesOpen(true) : undefined}
      />
      <PayrollTabs tab={tab} month={month} reportOn={report.data?.settings.enabled ?? false} />

      {tab === 'payroll' ? (
        <PayrollSection
          month={month}
          months={months}
          companyWide={companyWide}
          view={view}
          departmentId={departmentId}
          budget={budget}
          scopeLabel={scopeLabel}
          payroll={payroll.data}
          failed={payroll.isError}
          estimates={estimates.data?.workers}
          departmentOptions={departments.data?.departments ?? []}
          onSearch={setSearch}
        />
      ) : (
        <ReportSection role={role as ReportRole} department={scopeLabel} />
      )}

      {estimates.data ? (
        <EstimatesDialog
          open={estimatesOpen}
          onOpenChange={setEstimatesOpen}
          data={estimates.data}
        />
      ) : null}
    </>
  );
}

interface PayrollSectionProps {
  month: string;
  months: readonly string[];
  companyWide: boolean;
  view: PayrollView;
  departmentId: string | undefined;
  budget: BudgetFilter;
  scopeLabel: string;
  payroll: Payroll | undefined;
  failed: boolean;
  estimates: readonly WorkerEstimateEntry[] | undefined;
  departmentOptions: ReadonlyArray<{ id: string; name: string }>;
  onSearch: (next: PayrollSearch) => void;
}

function PayrollSection(props: PayrollSectionProps) {
  const { month, months, companyWide, view, departmentId, budget, payroll } = props;
  const previous = previousMonth(month, months);
  const before = useQuery({
    ...payrollQuery(previous ?? month, departmentId),
    enabled: previous !== null,
  });
  const byDepartment = useQuery({
    ...payrollDepartmentsQuery(month),
    enabled: companyWide && view === 'departments',
  });
  const estimateMap = useMemo(
    () => new Map((props.estimates ?? []).map((entry) => [entry.workerId, entry])),
    [props.estimates],
  );

  if (props.failed || byDepartment.isError) {
    return (
      <Callout tone="danger" role="alert">
        {t('app.error.generic')}
      </Callout>
    );
  }
  if (!payroll) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('payroll.loading')}
      </p>
    );
  }

  const empty = isEmptyMonth(payroll);
  const rows = filterByBudget(payroll.workers, budget);
  const warningCount = filterByBudget(payroll.workers, 'warning').length;
  const exhaustedCount = filterByBudget(payroll.workers, 'exhausted').length;
  const totalLabel =
    payroll.scope.kind === 'company' && !departmentId
      ? tf('payroll.total.company', { count: payroll.workers.length })
      : tf('payroll.total.scope', {
          department: departmentId
            ? departmentLabel(props.departmentOptions.find((row) => row.id === departmentId)?.name)
            : props.scopeLabel,
          count: payroll.workers.length,
        });

  return (
    <>
      <BudgetBanner month={month} workers={payroll.workers} />
      <PayrollKpis
        month={month}
        totals={payroll.totals}
        workerCount={payroll.workers.length}
        previous={
          previous && before.data
            ? { month: previous, chargeVnd: before.data.totals.chargeVnd }
            : null
        }
      />

      <section aria-label={t('payroll.tab.payroll')} className={`${card} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          {companyWide ? (
            <fieldset className="flex rounded-lg bg-muted p-1">
              <legend className="sr-only">{t('payroll.view.label')}</legend>
              {(['workers', 'departments'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  onClick={() =>
                    props.onSearch({ view: value, department: undefined, budget: undefined })
                  }
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                    view === value
                      ? 'bg-card text-foreground shadow-[var(--shadow-sm)]'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t(`payroll.view.${value}`)}
                </button>
              ))}
            </fieldset>
          ) : (
            <span className="inline-flex h-8 items-center rounded-full bg-primary-soft px-3 text-sm font-medium text-primary-ink">
              {tf('payroll.scope', { department: props.scopeLabel })}
            </span>
          )}
          {view === 'workers' && !empty ? (
            <div className="flex flex-wrap gap-2">
              {companyWide ? (
                <Select
                  aria-label={t('payroll.filter.department')}
                  className="h-9 w-auto text-sm"
                  value={departmentId ?? ''}
                  onChange={(event) =>
                    props.onSearch({ department: event.target.value || undefined })
                  }
                >
                  <option value="">
                    {tf('payroll.filter.departmentAll', { count: props.departmentOptions.length })}
                  </option>
                  {props.departmentOptions.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </Select>
              ) : null}
              <Select
                aria-label={t('payroll.filter.budget')}
                className="h-9 w-auto text-sm"
                value={budget}
                onChange={(event) =>
                  props.onSearch({
                    budget:
                      event.target.value === 'all'
                        ? undefined
                        : (event.target.value as BudgetFilter),
                  })
                }
              >
                <option value="all">{t('payroll.filter.budgetAll')}</option>
                <option value="warning">
                  {tf('payroll.filter.budgetWarning', { count: warningCount })}
                </option>
                <option value="exhausted">
                  {tf('payroll.filter.budgetExhausted', { count: exhaustedCount })}
                </option>
              </Select>
            </div>
          ) : null}
        </div>

        {empty ? (
          <EmptyMonth month={month} />
        ) : view === 'departments' ? (
          byDepartment.data ? (
            <DepartmentsTable data={byDepartment.data} />
          ) : (
            <p role="status" className="p-5 text-sm text-muted-foreground">
              {t('payroll.loading')}
            </p>
          )
        ) : rows.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">{t('payroll.filter.noRows')}</p>
        ) : (
          <WorkersTable
            month={month}
            rows={rows}
            overhead={budget === 'all' ? payroll.overhead : null}
            totals={payroll.totals}
            totalLabel={totalLabel}
            estimates={estimateMap}
          />
        )}
      </section>

      {empty ? null : (
        <footer className="mt-3 grid gap-1 text-xs text-muted-foreground">
          <p>{t('payroll.foot.money')}</p>
          {payroll.multipliersPermille.length > 0 ? (
            <p>
              {tf('payroll.foot.multipliers', {
                list: payroll.multipliersPermille.map(multiplierLabel).join(', '),
              })}
            </p>
          ) : null}
          <p>{t('payroll.foot.estimate')}</p>
        </footer>
      )}
    </>
  );
}

function EmptyMonth({ month }: { month: string }) {
  return (
    <div className="grid justify-items-center gap-2 px-6 py-12 text-center">
      <h2 className="font-semibold">{tf('payroll.empty.title', { month: monthText(month) })}</h2>
      <p className="max-w-[52ch] text-sm text-muted-foreground">{t('payroll.empty.body')}</p>
      <Button asChild variant="outline" className="mt-2">
        <Link to="/workers">{t('payroll.empty.cta')}</Link>
      </Button>
    </div>
  );
}

function ReportSection({ role, department }: { role: ReportRole; department: string }) {
  const report = useQuery(myReportQuery);
  if (report.isError) {
    return (
      <Callout tone="danger" role="alert">
        {t('app.error.generic')}
      </Callout>
    );
  }
  if (!report.data) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t('payroll.loading')}
      </p>
    );
  }
  const viaEmail =
    recipientChannel({
      telegramLinked: report.data.telegramLinked,
      botUsername: report.data.settings.telegramWorkerChannelId ? 'set' : null,
    }).kind !== 'telegram';
  return (
    <section
      aria-label={t('payroll.report.region')}
      className="grid grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-start gap-4 max-[1099px]:grid-cols-1"
    >
      <div className="grid gap-4">
        <ReportSettingsCard report={report.data} role={role} department={department} />
        {role === 'manager' ? null : <ReportRecipients />}
      </div>
      <ReportPreview viaEmail={viaEmail} />
    </section>
  );
}

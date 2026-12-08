import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Send } from 'lucide-react';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Select } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  isBotNotAllowed,
  type MyReport,
  minuteLabel,
  myReportQuery,
  REPORT_DAYS,
  REPORT_DEFAULT_MINUTE,
  REPORT_KEY,
  REPORT_MINUTES,
  type ReportDays,
  type ReportSettings,
  sameSettings,
  saveMyReport,
  sendTestReport,
  testSendFailure,
} from '@/lib/morning-report';
import { card } from './format.ts';

type Notice = { tone: 'success' | 'danger'; text: string } | null;

interface ReportSettingsCardProps {
  report: MyReport;
  role: 'owner' | 'admin' | 'manager';
  /** "Phòng Kinh doanh" for a Trưởng phòng; unused for Owner / Admin. */
  department: string;
}

/**
 * The viewer's own morning-report settings (D5). "Gửi thử" uses the saved settings, so it waits
 * until the form is saved; a bot that is no longer allowed is reported and the list reloaded.
 */
export function ReportSettingsCard({ report, role, department }: ReportSettingsCardProps) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<ReportSettings>(report.settings);
  const [notice, setNotice] = useState<Notice>(null);
  const dirty = !sameSettings(draft, report.settings);
  const update = (next: Partial<ReportSettings>) => {
    setDraft((current) => ({ ...current, ...next }));
    setNotice(null);
  };

  const save = useMutation({
    mutationFn: () => saveMyReport(draft),
    onSuccess: (saved) => {
      queryClient.setQueryData(myReportQuery.queryKey, saved);
      setDraft(saved.settings);
      setNotice({ tone: 'success', text: t('payroll.report.saved') });
      void queryClient.invalidateQueries({ queryKey: REPORT_KEY });
    },
    onError: (error) => {
      if (isBotNotAllowed(error)) {
        setNotice({ tone: 'danger', text: t('payroll.report.botNotAllowed') });
        setDraft((current) => ({ ...current, telegramWorkerChannelId: null }));
        void queryClient.invalidateQueries({ queryKey: myReportQuery.queryKey });
        return;
      }
      setNotice({ tone: 'danger', text: apiErrorMessage(error) });
    },
  });

  const test = useMutation({
    mutationFn: sendTestReport,
    onSuccess: ({ delivery }) =>
      setNotice({
        tone: delivery === 'failed' ? 'danger' : 'success',
        text: t(`payroll.report.test.${delivery}`),
      }),
    onError: (error) =>
      setNotice({ tone: 'danger', text: t(`payroll.report.test.${testSendFailure(error)}`) }),
  });

  const busy = save.isPending || test.isPending;
  const lead =
    role === 'manager'
      ? tf('payroll.report.lead.manager', { department })
      : t(role === 'admin' ? 'payroll.report.lead.admin' : 'payroll.report.lead.owner');

  return (
    <section aria-labelledby="report-title" className={`${card} grid content-start gap-5 p-5`}>
      <header>
        <h2 id="report-title" className="text-lg font-semibold">
          {t('payroll.report.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{lead}</p>
      </header>

      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <span>
            <span className="block font-medium">{t('payroll.report.enable')}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">
              {t('payroll.report.enableHint')}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="payroll-switch mt-0.5"
            checked={draft.enabled}
            aria-checked={draft.enabled}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
        </label>

        <div className="grid grid-cols-2 gap-4 max-[639px]:grid-cols-1">
          <Field id="report-time" label={t('payroll.report.time')}>
            {(props) => (
              <Select
                {...props}
                value={draft.sendMinute}
                onChange={(event) => update({ sendMinute: Number(event.target.value) })}
              >
                {REPORT_MINUTES.map((minute) => (
                  <option key={minute} value={minute}>
                    {minute === REPORT_DEFAULT_MINUTE
                      ? tf('payroll.report.timeDefault', { time: minuteLabel(minute) })
                      : minuteLabel(minute)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field id="report-days" label={t('payroll.report.days')}>
            {(props) => (
              <Select
                {...props}
                value={draft.days}
                onChange={(event) => update({ days: event.target.value as ReportDays })}
              >
                {REPORT_DAYS.map((days) => (
                  <option key={days} value={days}>
                    {t(`payroll.report.days.${days}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        <div className="grid gap-1.5">
          <p className="text-sm font-medium">{t('payroll.report.channel')}</p>
          <div
            className={`flex items-start gap-3 rounded-lg p-3.5 text-sm ${
              report.telegramLinked ? 'bg-success-soft text-success-ink' : 'bg-muted'
            }`}
          >
            {report.telegramLinked ? (
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            ) : null}
            <span>
              <span className="block font-semibold">
                {t(report.telegramLinked ? 'payroll.report.linked' : 'payroll.report.notLinked')}
              </span>
              <span className="block text-muted-foreground">
                {t(
                  report.telegramLinked
                    ? 'payroll.report.linkedHint'
                    : 'payroll.report.notLinkedHint',
                )}
              </span>
            </span>
          </div>
        </div>

        <Field id="report-bot" label={t('payroll.report.bot')} hint={t('payroll.report.botHint')}>
          {(props) => (
            <Select
              {...props}
              value={draft.telegramWorkerChannelId ?? ''}
              onChange={(event) => update({ telegramWorkerChannelId: event.target.value || null })}
            >
              <option value="">{t('payroll.report.botNone')}</option>
              {report.bots.map((bot) => (
                <option key={bot.workerChannelId} value={bot.workerChannelId}>
                  {tf('payroll.report.botOption', {
                    worker: bot.workerName,
                    bot: bot.botUsername,
                  })}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Callout tone="info">
          {role === 'manager'
            ? tf('payroll.report.scope.department', { department })
            : t('payroll.report.scope.company')}
        </Callout>

        {notice ? (
          <Callout tone={notice.tone === 'success' ? 'info' : 'danger'} role="status">
            {notice.text}
          </Callout>
        ) : null}

        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty ? (
            <span id="report-test-hint" className="text-xs text-muted-foreground">
              {t('payroll.report.testUnsaved')}
            </span>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={dirty || busy}
            aria-describedby={dirty ? 'report-test-hint' : undefined}
            onClick={() => {
              setNotice(null);
              test.mutate();
            }}
          >
            <Send aria-hidden="true" />
            {t(test.isPending ? 'payroll.report.testing' : 'payroll.report.test')}
          </Button>
          <Button type="submit" disabled={!dirty || busy}>
            {save.isPending ? <Spinner /> : null}
            {t(save.isPending ? 'payroll.report.saving' : 'payroll.report.save')}
          </Button>
        </div>
      </form>
    </section>
  );
}

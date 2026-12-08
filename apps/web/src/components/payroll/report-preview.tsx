import { useQuery } from '@tanstack/react-query';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { reportPreviewQuery } from '@/lib/morning-report';
import { card } from './format.ts';

/** "2026-12-07" → "07/12". */
function dayLabel(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/**
 * The Telegram message exactly as the viewer would get it (D6). The text is shown as text
 * (never HTML), and the approval buttons are only a picture of the real ones.
 */
export function ReportPreview({ viaEmail }: { viaEmail: boolean }) {
  const preview = useQuery(reportPreviewQuery);
  return (
    <section aria-labelledby="preview-title" className={`${card} grid content-start gap-4 p-5`}>
      <header>
        <h2 id="preview-title" className="text-lg font-semibold">
          {t('payroll.preview.title')}
        </h2>
        {preview.data ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {tf('payroll.preview.subtitle', {
              from: dayLabel(preview.data.period.from),
              to: dayLabel(preview.data.period.to),
            })}
          </p>
        ) : null}
      </header>

      {preview.isError ? (
        <Callout tone="danger" role="alert">
          {t('app.error.generic')}
        </Callout>
      ) : !preview.data ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('payroll.preview.loading')}
        </p>
      ) : preview.data.empty || preview.data.text === null ? (
        <p className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
          {t('payroll.preview.empty')}
        </p>
      ) : (
        <div className="rounded-xl bg-[oklch(94%_0.02_230)] p-3">
          <div className="max-w-[46ch] rounded-lg bg-card p-3.5 text-sm leading-relaxed whitespace-pre-wrap shadow-[var(--shadow-sm)] [overflow-wrap:anywhere]">
            {preview.data.text}
          </div>
          {preview.data.approvals.length > 0 ? (
            <div className="mt-2 grid max-w-[46ch] gap-1.5">
              <p className="text-xs text-muted-foreground">{t('payroll.preview.buttons')}</p>
              {preview.data.approvals.map(({ code }) => (
                <div key={code} className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled
                    className="rounded-md bg-card/80 px-2 py-1.5 text-center text-xs font-medium cursor-default"
                  >
                    {tf('payroll.preview.approve', { code })}
                  </button>
                  <button
                    type="button"
                    disabled
                    className="rounded-md bg-card/80 px-2 py-1.5 text-center text-xs font-medium cursor-default"
                  >
                    {tf('payroll.preview.reject', { code })}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {viaEmail ? <Callout tone="info">{t('payroll.preview.email')}</Callout> : null}
    </section>
  );
}

import { useQuery } from '@tanstack/react-query';
import { StatusBadge } from '@/components/ui/badge';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import {
  minuteLabel,
  type ReportRecipient,
  recipientChannel,
  recipientsQuery,
} from '@/lib/morning-report';
import { card } from './format.ts';

function channelText(recipient: ReportRecipient): string {
  const channel = recipientChannel(recipient);
  if (channel.kind === 'telegram') {
    return tf('payroll.recipients.telegram', { bot: channel.botUsername });
  }
  return t(
    channel.kind === 'not_linked' ? 'payroll.recipients.notLinked' : 'payroll.recipients.noBot',
  );
}

/** Who gets the morning report in the company (Owner / Admin only, spec "Ai nhận báo cáo sáng"). */
export function ReportRecipients() {
  const recipients = useQuery(recipientsQuery);
  return (
    <section aria-labelledby="recipients-title" className={`${card} grid content-start gap-4 p-5`}>
      <header>
        <h2 id="recipients-title" className="text-lg font-semibold">
          {t('payroll.recipients.title')}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('payroll.recipients.lead')}</p>
      </header>
      {recipients.isError ? (
        <Callout tone="danger" role="alert">
          {t('app.error.generic')}
        </Callout>
      ) : !recipients.data ? null : recipients.data.recipients.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('payroll.recipients.empty')}</p>
      ) : (
        <ul className="grid divide-y">
          {recipients.data.recipients.map((recipient) => (
            <li
              key={recipient.memberId}
              className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
            >
              <span className="min-w-0">
                <span className="block font-medium">
                  <bdi>{recipient.name}</bdi>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {recipient.role === 'manager' ? (
                    <>
                      {tf('payroll.recipients.managerOf', { department: '' }).trimEnd()}{' '}
                      <bdi>{recipient.departmentName ?? ''}</bdi>
                    </>
                  ) : (
                    t('payroll.recipients.company')
                  )}
                  {' · '}
                  {tf('payroll.recipients.schedule', {
                    time: minuteLabel(recipient.settings.sendMinute),
                    days: t(`payroll.recipients.days.${recipient.settings.days}`),
                  })}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {channelText(recipient)}
                </span>
              </span>
              <StatusBadge tone={recipient.settings.enabled ? 'success' : 'muted'}>
                {t(recipient.settings.enabled ? 'payroll.recipients.on' : 'payroll.recipients.off')}
              </StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

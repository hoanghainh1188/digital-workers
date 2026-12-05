import { CircleAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Callout } from '@/components/ui/callout';
import { WorkerAvatar } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import {
  type ApprovalDetail,
  asRecord,
  clockPercent,
  editedFields,
  hoursWaited,
  myDecision,
  timeLeft,
} from '@/lib/approvals';
import { parseRecipients } from '@/lib/email-connector';
import { parseVnd } from '@/lib/workers';
import { DecideBar, SettledLine } from './footer.tsx';
import { formatAt, leftText, trailOf, whyLines } from './format.ts';
import {
  draftOf,
  isConnectorPayload,
  isEmailPayload,
  isListField,
  isMoneyField,
  PayloadView,
} from './payload.tsx';

/** One approval, as in docs/design/screens/approval-inbox.html `.detail` (task 7.2). */
export function ApprovalDetailView({
  detail,
  memberId,
}: {
  detail: ApprovalDetail;
  memberId: string;
}) {
  const proposed = asRecord(detail.proposedPayload);
  const approved = asRecord(detail.approvedPayload);
  const shown = approved ?? proposed;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const decidable = detail.canDecide && detail.status === 'pending';
  const isEditing = editing && decidable && detail.canEdit && proposed !== null;
  const { edited, moneyError } = parseDraft(proposed ?? {}, draft, detail.editable);
  const mine = myDecision(detail.groups, memberId);
  const titleId = `approval-${detail.id}-title`;

  function startEdit() {
    setDraft(draftOf(proposed ?? {}, detail.editable));
    setEditing(true);
  }

  return (
    <article className="approval-detail" aria-labelledby={titleId}>
      <header className="approval-head">
        <WorkerAvatar name={detail.worker.name} color={0} />
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg leading-snug font-semibold">
            {tf('approvals.detail.title', {
              worker: detail.worker.name,
              action: detail.actionLabel,
            })}
          </h2>
          <div className="approval-tags">
            <span className="approval-act">{detail.actionLabel}</span>
            <span>
              {t('approvals.detail.code')}{' '}
              <b className="text-foreground tabular-nums">{detail.code}</b>
            </span>
            <span>{tf('approvals.detail.created', { time: formatAt(detail.createdAt) })}</span>
          </div>
        </div>
      </header>

      {!decidable && detail.status === 'pending' && !mine ? (
        <Callout tone="info" className="mx-6 mt-4 max-[560px]:mx-4">
          {t('approvals.detail.noRight')}
        </Callout>
      ) : null}
      {decidable && detail.reminded ? (
        <Callout tone="warning" className="mx-6 mt-4 max-[560px]:mx-4">
          {tf('approvals.detail.reminded', { at: formatAt(detail.expiresAt) })}
        </Callout>
      ) : null}

      <div className="approval-body">
        <section aria-labelledby={`${titleId}-why`}>
          <h3 className="approval-label" id={`${titleId}-why`}>
            {t('approvals.detail.why')}
          </h3>
          {whyLines(detail).map((line) => (
            <div
              key={line.text}
              className="approval-why"
              data-probation={line.probation ? '' : undefined}
            >
              {line.probation ? (
                <CircleAlert aria-hidden="true" />
              ) : (
                <ShieldCheck aria-hidden="true" />
              )}
              <span>
                {line.text}
                {line.mandatory ? (
                  <b className="ml-1.5 text-xs">· {t('approvals.detail.why.mandatory')}</b>
                ) : null}
              </span>
            </div>
          ))}
        </section>

        <section aria-labelledby={`${titleId}-asked`}>
          <h3 className="approval-label" id={`${titleId}-asked`}>
            {t('approvals.detail.asked')}
          </h3>
          {detail.request.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('approvals.detail.asked.none')}</p>
          ) : (
            detail.request.map((text, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: messages have no id here and never reorder.
              <blockquote key={index} className="approval-asked">
                {text}
                {index === detail.request.length - 1 && detail.assigner ? (
                  <small className="mt-1 block text-xs text-muted-foreground">
                    {detail.assigner.name}
                  </small>
                ) : null}
              </blockquote>
            ))
          )}
        </section>

        <section aria-labelledby={`${titleId}-plan`}>
          <h3 className="approval-label" id={`${titleId}-plan`}>
            {isEditing
              ? t('approvals.detail.plan.edit')
              : approved && proposed && JSON.stringify(approved) !== JSON.stringify(proposed)
                ? t('approvals.detail.plan.edited')
                : t('approvals.detail.plan')}
          </h3>
          {shown && isConnectorPayload(shown) && !isEmailPayload(shown) ? (
            // A connector action (Sheets): its own summary, file · sheet · range + values (D11).
            <p className="approval-preview whitespace-pre-line" data-testid="approval-summary">
              {detail.summary}
            </p>
          ) : shown ? (
            <PayloadView
              payload={isEditing ? (proposed ?? {}) : shown}
              editing={isEditing}
              editable={detail.editable}
              draft={draft}
              onDraft={(field, value) => setDraft((current) => ({ ...current, [field]: value }))}
              idPrefix={`edit-${detail.id}`}
              moneyError={moneyError}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('approvals.detail.plan.gone')}</p>
          )}
          {isEditing ? (
            <p className="mt-2 text-xs text-muted-foreground">{t('approvals.detail.edit.hint')}</p>
          ) : null}
        </section>

        {detail.status === 'pending' ? <Clock detail={detail} titleId={titleId} /> : null}

        <section aria-labelledby={`${titleId}-trail`}>
          <h3 className="approval-label" id={`${titleId}-trail`}>
            {t('approvals.detail.trail')}
          </h3>
          <ol className="approval-trail">
            {trailOf(detail).map((entry) => (
              <li key={entry.key}>
                <time dateTime={entry.at}>{formatAt(entry.at)}</time>
                <span className={entry.strong ? 'font-semibold text-foreground' : undefined}>
                  {entry.text}
                </span>
              </li>
            ))}
            {detail.resultText ? (
              <li>
                <span aria-hidden="true" />
                <span>{detail.resultText}</span>
              </li>
            ) : null}
          </ol>
        </section>
      </div>

      {decidable ? (
        <DecideBar
          detail={detail}
          editing={isEditing}
          editedCount={edited ? Object.keys(edited).length : 0}
          canSubmitEdit={edited !== null && Object.keys(edited).length > 0}
          edited={edited}
          onEdit={startEdit}
          onDiscard={() => setEditing(false)}
        />
      ) : (
        <SettledLine detail={detail} memberId={memberId} />
      )}
    </article>
  );
}

function Clock({ detail, titleId }: { detail: ApprovalDetail; titleId: string }) {
  const left = timeLeft(detail.expiresAt);
  const percent = clockPercent(detail.createdAt);
  const hours = Math.floor(hoursWaited(detail.createdAt));
  return (
    <section aria-labelledby={`${titleId}-clock`}>
      <h3 className="approval-label" id={`${titleId}-clock`}>
        {t('approvals.detail.clock')}
      </h3>
      <div className="approval-clock">
        <p className="text-sm">
          {tf('approvals.detail.clock.now', {
            left: leftText(left),
            at: formatAt(detail.expiresAt),
          })}
        </p>
        <div
          className="approval-clock-bar"
          data-warn={detail.reminded ? '' : undefined}
          role="img"
          aria-label={tf('approvals.detail.clock.bar', { hours })}
        >
          <i style={{ width: `${percent}%` }} />
        </div>
        <div className="approval-clock-legend" aria-hidden="true">
          <span>{t('approvals.detail.clock.start')}</span>
          <span>
            <span>{t('approvals.detail.clock.remind')}</span>
            <span>{t('approvals.detail.clock.end')}</span>
          </span>
        </div>
      </div>
    </section>
  );
}

/** The draft as the API wants it: only changed fields, money as whole đồng. */
function parseDraft(
  proposed: Readonly<Record<string, unknown>>,
  draft: Readonly<Record<string, string>>,
  editable: readonly string[],
): { edited: Record<string, unknown> | null; moneyError: string | null } {
  const values: Record<string, unknown> = {};
  for (const field of editable) {
    if (!(field in draft)) continue;
    const text = draft[field] ?? '';
    if (isListField(field) && isEmailPayload(proposed)) {
      const list = parseRecipients(text);
      if (list.length === 0 && proposed[field] === undefined) continue;
      values[field] = list;
      continue;
    }
    if (!isMoneyField(field)) {
      values[field] = text;
      continue;
    }
    if (text.trim() === '' && proposed[field] === undefined) continue;
    const amount = parseVnd(text);
    if (amount === null) return { edited: null, moneyError: t('approvals.decide.amountInvalid') };
    values[field] = amount;
  }
  return { edited: editedFields(proposed, values, editable), moneyError: null };
}

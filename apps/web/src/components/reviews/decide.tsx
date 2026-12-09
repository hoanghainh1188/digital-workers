import { type ApprovalMissing, REVIEW_NOTE_MAX, SEVERITY_TEXTS } from '@dw/core/review';
import type { RiskLevel } from '@dw/core/skills';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Circle } from 'lucide-react';
import { useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Select, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  allowedRisks,
  fullApprovalReady,
  type ReviewDetail,
  reviewErrorMessage,
  useApproveReview,
  useRescanReview,
} from '@/lib/reviews';
import { RejectDialog } from './reject-dialog.tsx';

/**
 * "Quyết" (design D4, D5): the final risk (the system's level or higher), a note, and
 * Duyệt nhanh for low / medium or Duyệt đầy đủ behind the three conditions for high. The API
 * is the real check; this panel only keeps the button off until the conditions hold.
 */
export function DecidePanel({
  detail,
  acknowledged,
  risk,
  full,
  onRiskChange,
  onPart,
}: {
  detail: ReviewDetail;
  acknowledged: ReadonlySet<string>;
  /** The final risk picked (the system's level or higher), held by the detail view. */
  risk: RiskLevel;
  /** Full approval: the system's or the picked risk is high (same rule as the API). */
  full: boolean;
  onRiskChange: (risk: RiskLevel) => void;
  /** Jump to a part of a review with scripts (each unmet script condition is a button). */
  onPart?: ((part: 'script' | 'trial') => void) | undefined;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const approve = useApproveReview(detail.id);
  const rescan = useRescanReview(detail.id);
  const state = fullApprovalReady({
    viewedByMe: detail.viewedByMe,
    findings: detail.findings,
    acknowledged,
    note,
    script: detail.script,
  });
  const scripted = Boolean(detail.script?.required);
  const noteId = `note-${detail.id}`;
  const riskId = `risk-${detail.id}`;
  const busy = approve.isPending || rescan.isPending;

  function submit() {
    const trimmed = note.trim();
    approve.mutate({
      scanRevision: detail.scanRevision,
      risk,
      ...(trimmed ? { note: trimmed } : {}),
      ...(full ? { acknowledged: [...acknowledged] } : {}),
    });
  }

  function reload() {
    approve.reset();
    rescan.reset();
    void queryClient.invalidateQueries({ queryKey: ['reviews', 'detail', detail.id] });
  }

  return (
    <section aria-labelledby={`decide-${detail.id}`} className="review-decide">
      <h3 id={`decide-${detail.id}`} className="review-h3">
        {t('reviews.decide.title')}
      </h3>
      <DecideError
        error={approve.error ?? rescan.error}
        onReload={reload}
        onRescan={() => rescan.mutate()}
      />
      {rescan.isSuccess ? (
        <Callout tone="info" role="status">
          {t('reviews.decide.rescanned')}
        </Callout>
      ) : null}

      <Field
        id={riskId}
        label={t('reviews.decide.risk')}
        hint={
          detail.risk === 'high'
            ? t('reviews.decide.riskHintHigh')
            : tf('reviews.decide.riskHint', { level: SEVERITY_TEXTS[detail.risk] })
        }
      >
        {(props) => (
          <Select
            {...props}
            value={risk}
            onChange={(event) => onRiskChange(event.target.value as RiskLevel)}
            className="max-w-[16rem]"
          >
            {allowedRisks(detail.risk).map((level) => (
              <option key={level} value={level}>
                {SEVERITY_TEXTS[level]}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        id={noteId}
        label={
          <>
            {t('reviews.decide.note')}{' '}
            <span className="font-normal text-muted-foreground">
              {t(full ? 'reviews.decide.noteRequired' : 'reviews.decide.noteOptional')}
            </span>
          </>
        }
        hint={tf('reviews.decide.counter', { n: note.length, max: REVIEW_NOTE_MAX })}
      >
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            maxLength={REVIEW_NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>

      {full ? (
        <Checks
          missing={state.missing}
          unread={state.unread}
          scripted={scripted}
          unviewedScripts={state.unviewedScripts.length}
          onPart={onPart}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {full ? (
          <Button type="button" disabled={!state.ready || busy} onClick={submit}>
            {approve.isPending ? <Spinner /> : null}
            {t('reviews.decide.full')}
          </Button>
        ) : (
          <Button type="button" disabled={busy} onClick={submit}>
            {approve.isPending ? <Spinner /> : null}
            {t('reviews.decide.quick')}
          </Button>
        )}
        <Button
          type="button"
          variant="dangerOutline"
          disabled={busy}
          onClick={() => setRejecting(true)}
        >
          {t('reviews.decide.reject')}
        </Button>
        <Button type="button" variant="outline" disabled={busy} onClick={() => rescan.mutate()}>
          {rescan.isPending ? <Spinner /> : null}
          {t('reviews.decide.rescan')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          scripted
            ? 'reviews.decide.noQuickScript'
            : full
              ? 'reviews.decide.noQuick'
              : 'reviews.decide.quickHint',
        )}
      </p>
      <RejectDialog open={rejecting} onOpenChange={setRejecting} reviewId={detail.id} />
    </section>
  );
}

function DecideError({
  error,
  onReload,
  onRescan,
}: {
  error: unknown;
  onReload: () => void;
  onRescan: () => void;
}) {
  if (!error) return null;
  const code = error instanceof ApiError ? error.code : null;
  const changed = code === 'review_changed' || code === 'not_pending';
  return (
    <Callout tone={changed ? 'warning' : 'danger'} role="alert">
      <p>{reviewErrorMessage(error)}</p>
      {changed ? (
        <Button type="button" variant="outline" className="mt-2 h-8 px-3" onClick={onReload}>
          {t('reviews.decide.reload')}
        </Button>
      ) : null}
      {code === 'scan_required' ? (
        <Button type="button" variant="outline" className="mt-2 h-8 px-3" onClick={onRescan}>
          {t('reviews.decide.rescan')}
        </Button>
      ) : null}
    </Callout>
  );
}

type CheckRow = {
  readonly key: ApprovalMissing;
  readonly text: string;
  readonly part?: 'script' | 'trial';
};

/**
 * "Rủi ro cao: cần đủ ba điều trước khi duyệt" with each condition met or not; a review with
 * scripts has five, and an unmet script condition is a button to its tab (design D2).
 */
function Checks({
  missing,
  unread,
  scripted,
  unviewedScripts,
  onPart,
}: {
  missing: readonly ApprovalMissing[];
  unread: number;
  scripted: boolean;
  unviewedScripts: number;
  onPart?: ((part: 'script' | 'trial') => void) | undefined;
}) {
  const rows: CheckRow[] = [
    { key: 'viewed', text: t('reviews.decide.check.viewed') },
    {
      key: 'acknowledgements',
      text: missing.includes('acknowledgements')
        ? tf('reviews.decide.check.ackTodo', { n: unread })
        : t('reviews.decide.check.ackDone'),
    },
    {
      key: 'note',
      text: missing.includes('note')
        ? t('reviews.decide.check.noteTodo')
        : t('reviews.decide.check.noteDone'),
    },
  ];
  if (scripted) {
    rows.splice(
      1,
      0,
      {
        key: 'scripts_viewed',
        part: 'script',
        text: missing.includes('scripts_viewed')
          ? tf('reviews.decide.check.scriptsTodo', { n: unviewedScripts })
          : t('reviews.decide.check.scriptsDone'),
      },
      {
        key: 'trial_run',
        part: 'trial',
        text: missing.includes('trial_run')
          ? t('reviews.decide.check.trialTodo')
          : t('reviews.decide.check.trialDone'),
      },
    );
  }
  return (
    <div className="review-checks" aria-live="polite">
      <p className="font-semibold">
        {t(scripted ? 'reviews.decide.checks.script' : 'reviews.decide.checks')}
      </p>
      <ul>
        {rows.map((row) => {
          const met = !missing.includes(row.key);
          const status = (
            <span className="sr-only">
              {' '}
              ({t(met ? 'reviews.decide.check.met' : 'reviews.decide.check.unmet')})
            </span>
          );
          return (
            <li key={row.key} data-met={met ? '' : undefined}>
              {met ? (
                <Check aria-hidden="true" className="size-4 shrink-0" />
              ) : (
                <Circle aria-hidden="true" className="size-4 shrink-0" />
              )}
              {!met && row.part && onPart ? (
                <button
                  type="button"
                  className="review-check-go"
                  onClick={() => onPart(row.part ?? 'script')}
                >
                  {row.text}
                  {status}
                </button>
              ) : (
                <span>
                  {row.text}
                  {status}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

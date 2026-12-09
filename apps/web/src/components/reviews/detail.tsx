import { findingText, notableFindings, SEVERITY_TEXTS } from '@dw/core/review';
import type { RiskLevel } from '@dw/core/skills';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import { Callout } from '@/components/ui/callout';
import { WorkerAvatar } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { scriptConditions } from '@/lib/review-scripts';
import {
  allowedRisks,
  excessGrantLabel,
  needsFullApproval,
  type ReviewDetail,
  type ReviewHistoryEntry,
  useAcknowledgements,
} from '@/lib/reviews';
import { DecidePanel } from './decide.tsx';
import {
  findingPlace,
  formatAt,
  kindText,
  Name,
  outcomeText,
  ReviewSubjectLine,
  Rich,
  RiskBadge,
} from './format.tsx';
import { ScriptPart } from './script-viewer.tsx';
import { TrialPart } from './trial-panel.tsx';

/** Parts of a review with scripts (design D2); the open one lives in the URL (`?part=`). */
export const REVIEW_PARTS = ['findings', 'script', 'trial', 'log'] as const;
export type ReviewPart = (typeof REVIEW_PARTS)[number];

/** Parts shown for this review: "Chạy thử" only while the scripts still need a trial. */
export function partsOf(detail: ReviewDetail): readonly ReviewPart[] {
  if (!detail.script) return [];
  return detail.script.required ? REVIEW_PARTS : ['findings', 'script', 'log'];
}

/**
 * One review (design `.detail`, spec review-screen): what was scanned, each finding with its
 * masked excerpt exactly as the API sent it (a text node in `<code>`), the log, and for
 * Owner / Admin the decide panel. Read-only roles get the "Owner / Admin quyết" line.
 */
export function ReviewDetailView({
  detail,
  part = 'findings',
  onPart = () => {},
}: {
  detail: ReviewDetail;
  /** Open part of a review with scripts; ignored without scripts. */
  part?: ReviewPart;
  onPart?: (part: ReviewPart) => void;
}) {
  const { acknowledged, toggle } = useAcknowledgements(detail.id, detail.scanRevision);
  const pending = detail.status === 'pending';
  // The final risk lives here, not in the panel: picking "Cao" on a medium review needs the
  // full approval (checkboxes included). A pick from an older scan, or one now below the
  // floor, falls back to the system's level.
  const [picked, setPicked] = useState<{ revision: number; risk: RiskLevel } | null>(null);
  const risk =
    picked &&
    picked.revision === detail.scanRevision &&
    allowedRisks(detail.risk).includes(picked.risk)
      ? picked.risk
      : detail.risk;
  // A review with script conditions is never quick (same rule as the API's checkApproval).
  const full = needsFullApproval(detail.risk, risk) || Boolean(detail.script?.required);
  const ticking = pending && detail.canDecide && full;
  const notable = new Set(notableFindings(detail.findings ?? []).map((finding) => finding.id));
  const parts = partsOf(detail);
  const openPart = parts.includes(part) ? part : 'findings';

  const findings = (
    <section aria-labelledby={`findings-${detail.id}`} className="grid gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={`findings-${detail.id}`} className="review-h3">
          {t('reviews.detail.findings')}
        </h3>
        <span className="text-xs text-muted-foreground">
          {detail.scanned
            ? tf('reviews.detail.scan', { n: detail.scanRevision })
            : t('reviews.unscanned')}
        </span>
      </div>
      {detail.scanned ? (
        <p className="text-xs text-muted-foreground">{t(`reviews.detail.scope.${detail.kind}`)}</p>
      ) : null}
      {ticking && notable.size > 0 ? (
        <p className="text-xs text-muted-foreground">
          {tf('reviews.decide.ackProgress', {
            done: [...acknowledged].filter((id) => notable.has(id)).length,
            total: notable.size,
          })}
        </p>
      ) : null}
      <FindingList
        detail={detail}
        ticking={ticking}
        notable={notable}
        acknowledged={acknowledged}
        onToggle={toggle}
      />
    </section>
  );

  return (
    <article className="review-detail" aria-labelledby={`review-${detail.id}`}>
      <header className="review-head">
        {detail.worker ? (
          <WorkerAvatar name={detail.worker.name} color={detail.worker.avatarColor} />
        ) : null}
        <div className="grid min-w-0 gap-1">
          <span className="review-kind">{kindText(detail.kind)}</span>
          <h2 id={`review-${detail.id}`} className="text-lg leading-snug font-semibold">
            <ReviewSubjectLine review={detail} />
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <RiskBadge risk={detail.finalRisk ?? detail.risk} />
            <span>
              <Rich
                k={`reviews.by.${detail.kind}`}
                values={{ name: <Name>{detail.requestedBy.name}</Name> }}
              />{' '}
              · <span className="tabular-nums">{formatAt(detail.createdAt)}</span>
            </span>
          </p>
          <SubjectLinks detail={detail} />
        </div>
      </header>

      <div className="review-body">
        {pending ? null : <Outcome detail={detail} />}
        {pending && !detail.canDecide ? (
          <Callout tone="info">
            <p className="font-semibold">{t('reviews.detail.viewOnly')}</p>
            <p>{t('reviews.detail.viewOnlyNote')}</p>
          </Callout>
        ) : null}

        {parts.length === 0 ? (
          findings
        ) : (
          <PartTabs detail={detail} parts={parts} open={openPart} onPart={onPart}>
            {openPart === 'findings' ? findings : null}
            {openPart === 'script' && detail.script ? (
              <ScriptPart
                reviewId={detail.id}
                scanRevision={detail.scanRevision}
                script={detail.script}
                canDecide={pending && detail.canDecide}
              />
            ) : null}
            {openPart === 'trial' && detail.script ? (
              <TrialPart
                reviewId={detail.id}
                scanRevision={detail.scanRevision}
                script={detail.script}
                canDecide={detail.canDecide}
                pending={pending}
              />
            ) : null}
            {openPart === 'log' ? <ReviewLog id={detail.id} history={detail.history} /> : null}
          </PartTabs>
        )}

        {pending && detail.canDecide ? (
          <DecidePanel
            detail={detail}
            acknowledged={acknowledged}
            risk={risk}
            full={full}
            onRiskChange={(next) => setPicked({ revision: detail.scanRevision, risk: next })}
            onPart={parts.length > 0 ? onPart : undefined}
          />
        ) : null}

        {parts.length === 0 ? <ReviewLog id={detail.id} history={detail.history} /> : null}
      </div>
    </article>
  );
}

function SubjectLinks({ detail }: { detail: ReviewDetail }) {
  const link =
    'inline-flex items-center gap-1 text-xs font-medium text-primary-ink no-underline hover:underline';
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1">
      {detail.worker ? (
        <Link to="/workers/$id" params={{ id: detail.worker.id }} className={link}>
          {t('reviews.detail.openWorker')}
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </Link>
      ) : null}
      {detail.skill ? (
        <Link to="/skills/$id" params={{ id: detail.skill.id }} className={link}>
          {t('reviews.detail.openSkill')}
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </Link>
      ) : null}
    </p>
  );
}

function Outcome({ detail }: { detail: ReviewDetail }) {
  const text = detail.status === 'rejected' ? detail.rejectReason : detail.note;
  return (
    <div className="review-outcome-box" data-status={detail.status}>
      <p className="font-semibold">
        <span className="review-outcome" data-status={detail.status}>
          {outcomeText(detail)}
        </span>
        {detail.decidedBy && detail.decidedAt ? (
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            <Rich
              k="reviews.detail.decidedBy"
              values={{
                name: <Name>{detail.decidedBy.name}</Name>,
                at: formatAt(detail.decidedAt),
              }}
            />
          </span>
        ) : null}
      </p>
      {detail.status === 'superseded' ? (
        <p className="text-sm text-muted-foreground">{t('reviews.supersededNote')}</p>
      ) : null}
      {text ? (
        <p className="text-sm">
          <span className="font-medium">
            {t(detail.status === 'rejected' ? 'reviews.detail.reason' : 'reviews.detail.note')}:
          </span>{' '}
          <q className="[overflow-wrap:anywhere]">{text}</q>
        </p>
      ) : null}
    </div>
  );
}

function FindingList({
  detail,
  ticking,
  notable,
  acknowledged,
  onToggle,
}: {
  detail: ReviewDetail;
  ticking: boolean;
  notable: ReadonlySet<string>;
  acknowledged: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  if (detail.findings === null) {
    return <p className="text-sm text-muted-foreground">{t('reviews.detail.unscanned')}</p>;
  }
  if (detail.findings.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('reviews.detail.findingsNone')}</p>;
  }
  return (
    <ul className="review-findings">
      {detail.findings.map((finding) => {
        const checkId = `ack-${detail.id}-${finding.id}`;
        const place = findingPlace(finding);
        return (
          <li key={finding.id} className="review-finding" data-sev={finding.severity}>
            <span className="review-sev" data-sev={finding.severity}>
              {SEVERITY_TEXTS[finding.severity]}
            </span>
            <div className="grid min-w-0 gap-1">
              <p className="text-sm font-medium">{findingText(finding.ruleId, finding.params)}</p>
              {place ? (
                <p className="text-xs text-muted-foreground">
                  <bdi>{place}</bdi>
                </p>
              ) : null}
              {finding.ruleId === 'excess_grant' ? (
                <p className="text-xs text-muted-foreground">{excessGrantLabel(finding.params)}</p>
              ) : null}
              {finding.excerpt ? <code className="review-excerpt">{finding.excerpt}</code> : null}
            </div>
            {ticking && notable.has(finding.id) ? (
              <label htmlFor={checkId} className="review-ack">
                <input
                  id={checkId}
                  type="checkbox"
                  checked={acknowledged.has(finding.id)}
                  onChange={() => onToggle(finding.id)}
                />
                {t('reviews.finding.read')}
              </label>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function logText(entry: ReviewHistoryEntry) {
  const name = entry.actor ? <Name>{entry.actor.name}</Name> : t('reviews.system');
  switch (entry.action) {
    case 'review.approved':
      return (
        <Rich
          k="reviews.log.approved"
          values={{ name, mode: entry.mode ? t(`reviews.mode.${entry.mode}`) : '' }}
        />
      );
    case 'review.created':
      return <Rich k="reviews.log.created" values={{ name }} />;
    case 'review.rejected':
      return <Rich k="reviews.log.rejected" values={{ name }} />;
    case 'review.rescanned':
      return <Rich k="reviews.log.rescanned" values={{ name }} />;
    case 'review.superseded':
      return t('reviews.log.superseded');
  }
}

function ReviewLog({ id, history }: { id: string; history: readonly ReviewHistoryEntry[] }) {
  return (
    <section aria-labelledby={`log-${id}`} className="grid gap-2">
      <h3 id={`log-${id}`} className="review-h3">
        {t('reviews.detail.log')}
      </h3>
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('reviews.log.empty')}</p>
      ) : (
        <ol className="review-log">
          {withKeys(history).map(({ key, entry }) => (
            <li key={key}>
              <time dateTime={entry.at} className="tabular-nums">
                {formatAt(entry.at)}
              </time>
              <span>{logText(entry)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Stable keys for log rows: two rescans can share a timestamp, so repeats get a suffix. */
function withKeys(
  history: readonly ReviewHistoryEntry[],
): ReadonlyArray<{ key: string; entry: ReviewHistoryEntry }> {
  const seen = new Map<string, number>();
  return history.map((entry) => {
    const base = `${entry.at}-${entry.action}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base}-${count}`, entry };
  });
}

const PART_LABELS: Readonly<Record<ReviewPart, MessageKey>> = {
  findings: 'reviews.part.findings',
  script: 'reviews.part.script',
  trial: 'reviews.part.trial',
  log: 'reviews.part.log',
};

/** The small count beside a part's name ("2 / 3 đã xem", "đang chạy", …). */
function partBadge(detail: ReviewDetail, part: ReviewPart): string | null {
  const script = detail.script;
  if (part === 'findings') return detail.findings ? String(detail.findings.length) : null;
  if (!script) return null;
  if (part === 'script') {
    if (!script.required) return null;
    const done = script.files.filter((file) => file.viewedByMe).length;
    return tf('reviews.part.script.count', { done, total: script.files.length });
  }
  if (part === 'trial') {
    if (script.trialRuns.some((run) => run.status === 'running')) {
      return t('reviews.part.trial.running');
    }
    if (scriptConditions(script).trialDone) return t('reviews.part.trial.done');
    return t(
      script.trialRuns.length === 0 ? 'reviews.part.trial.none' : 'reviews.part.trial.failed',
    );
  }
  return null;
}

/** "Phát hiện · Script · Chạy thử · Nhật ký" (design D2), arrow keys move between tabs. */
function PartTabs({
  detail,
  parts,
  open,
  onPart,
  children,
}: {
  detail: ReviewDetail;
  parts: readonly ReviewPart[];
  open: ReviewPart;
  onPart: (part: ReviewPart) => void;
  children: ReactNode;
}) {
  const tabId = (part: ReviewPart) => `part-${detail.id}-${part}`;
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = parts[(parts.indexOf(open) + step + parts.length) % parts.length] ?? open;
    onPart(next);
    document.getElementById(tabId(next))?.focus();
  }
  return (
    <div className="grid gap-4">
      <div
        role="tablist"
        aria-label={t('reviews.part.label')}
        className="review-parts"
        onKeyDown={onKeyDown}
      >
        {parts.map((part) => {
          const badge = partBadge(detail, part);
          return (
            <button
              key={part}
              id={tabId(part)}
              type="button"
              role="tab"
              aria-selected={open === part}
              aria-controls={`${tabId(part)}-panel`}
              tabIndex={open === part ? 0 : -1}
              onClick={() => onPart(part)}
              className="review-part"
            >
              {t(PART_LABELS[part])}
              {badge ? <span className="review-part-n">{badge}</span> : null}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${tabId(open)}-panel`} aria-labelledby={tabId(open)}>
        {children}
      </div>
    </div>
  );
}

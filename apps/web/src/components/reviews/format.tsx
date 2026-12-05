import { type Finding, REVIEW_KIND_TEXTS, SEVERITY_TEXTS, type Severity } from '@dw/core/review';
import type { RiskLevel } from '@dw/core/skills';
import { Fragment, type ReactNode } from 'react';
import { formatAt } from '@/components/approvals/format';
import { isMessageKey, t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { levelLabel } from '@/lib/connectors';
import type { ReviewDetail, ReviewListItem } from '@/lib/reviews';

/**
 * Display helpers of the review screen (change add-review-ui). Names and excerpts come from
 * content that may be hostile (design D2): they are only ever React text nodes, names in
 * `<bdi>` so a direction mark cannot turn the words around them.
 */

export { formatAt };

/** A name from content, isolated for direction; "(không rõ)" when missing. */
export function Name({ children }: { children: string | null | undefined }) {
  return <bdi>{children?.trim() ? children : t('reviews.unknown')}</bdi>;
}

/**
 * `t(key)` with `{name}` placeholders filled by React nodes (not strings), so a value is a
 * text node or a `<bdi>`, never parsed markup.
 */
export function Rich({
  k,
  values,
}: {
  k: MessageKey;
  values: Readonly<Record<string, ReactNode>>;
}) {
  const parts = t(k).split(/(\{\w+\})/);
  return (
    <>
      {parts.map((part, index) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1];
        const key = `${index}-${part}`;
        return name && name in values ? (
          <Fragment key={key}>{values[name]}</Fragment>
        ) : (
          <Fragment key={key}>{part}</Fragment>
        );
      })}
    </>
  );
}

type SubjectSource = Pick<ReviewListItem, 'kind' | 'worker' | 'skill' | 'resource' | 'subject'>;

/** The one line that says what is reviewed ("Cho An lên chính thức", "Giao X cho Y"). */
export function ReviewSubjectLine({ review }: { review: SubjectSource }) {
  const connector = review.resource?.connector ?? review.subject.connector ?? '';
  const from = review.subject.fromLevel
    ? levelLabel(review.subject.fromLevel, connector).toLowerCase()
    : t('reviews.subject.noLevel');
  const to = review.subject.toLevel
    ? levelLabel(review.subject.toLevel, connector).toLowerCase()
    : '—';
  return (
    <Rich
      k={`reviews.subject.${review.kind}`}
      values={{
        worker: <Name>{review.worker?.name}</Name>,
        skill: <Name>{review.skill?.title}</Name>,
        resource: <Name>{review.resource?.title}</Name>,
        from,
        to,
      }}
    />
  );
}

export function kindText(kind: ReviewListItem['kind']): string {
  return REVIEW_KIND_TEXTS[kind];
}

export function riskText(risk: RiskLevel): string {
  return tf('reviews.riskBadge', { level: SEVERITY_TEXTS[risk].toLowerCase() });
}

/** Risk pill: red high, amber medium, grey low (design `.risk`). */
export function RiskBadge({ risk, plain = false }: { risk: RiskLevel; plain?: boolean }) {
  return (
    <span className="review-risk" data-risk={risk}>
      {plain ? SEVERITY_TEXTS[risk] : riskText(risk)}
    </span>
  );
}

/** "2 cao · 1 TB · 1 thấp", "Không có phát hiện" or "Chưa quét". */
export function FindingCounts({ counts }: { counts: Readonly<Record<Severity, number>> | null }) {
  if (!counts)
    return (
      <span className="review-count" data-sev="none">
        {t('reviews.unscanned')}
      </span>
    );
  const shown = (['high', 'medium', 'low'] as const).filter((sev) => counts[sev] > 0);
  if (shown.length === 0) {
    return (
      <span className="review-count" data-sev="none">
        {t('reviews.noFindings')}
      </span>
    );
  }
  return (
    <>
      {shown.map((sev) => (
        <span key={sev} className="review-count" data-sev={sev}>
          {tf(`reviews.count.${sev}`, { n: counts[sev] })}
        </span>
      ))}
    </>
  );
}

/** "Đã duyệt · nhanh", "Từ chối", "Đã thay". */
export function outcomeText(review: Pick<ReviewDetail, 'status' | 'decisionMode'>): string {
  const status = t(`reviews.status.${review.status}`);
  return review.status === 'approved' && review.decisionMode
    ? `${status} · ${t(`reviews.mode.${review.decisionMode}`)}`
    : status;
}

/** Where a finding is: "Mô tả công việc, dòng 4", "references/bang-gia.md, dòng 18". */
export function findingPlace(finding: Finding): string {
  const scopeKey = `reviews.scope.${finding.scope.split(':')[0] ?? ''}`;
  const pathKey = `reviews.path.${finding.path ?? ''}`;
  const scope = isMessageKey(scopeKey) ? t(scopeKey) : '';
  const where = finding.path ? (isMessageKey(pathKey) ? t(pathKey) : finding.path) : scope;
  const line = finding.line ? tf('reviews.where.line', { n: finding.line }) : '';
  return [where, line].filter(Boolean).join(', ');
}

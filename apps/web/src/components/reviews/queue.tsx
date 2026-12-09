import type { ReviewKind } from '@dw/core/review';
import { Link } from '@tanstack/react-router';
import { t } from '@/i18n/t';
import type { ReviewListItem } from '@/lib/reviews';
import {
  FindingCounts,
  formatAt,
  kindText,
  Name,
  ReviewSubjectLine,
  Rich,
  RiskBadge,
} from './format.tsx';

/** Pending reviews (design `.queue`): risk on the left edge, the open one `aria-current`. */
export function ReviewQueue({
  items,
  kind,
  currentId,
}: {
  items: readonly ReviewListItem[];
  kind: ReviewKind | null;
  currentId: string | null;
}) {
  return (
    <ul className="inbox-queue" aria-label={t('reviews.queue.label')}>
      {items.map((item) => (
        <li key={item.id}>
          <Link
            to="/reviews/$id"
            params={{ id: item.id }}
            search={{ tab: 'pending', kind: kind ?? undefined }}
            className="inbox-q review-q"
            data-risk={item.risk}
            aria-current={item.id === currentId ? 'page' : undefined}
          >
            <span className="review-q-top">
              <span className="review-kind">{kindText(item.kind)}</span>
              <span className="flex items-center gap-1.5">
                {item.hasScripts ? (
                  <span className="review-tag">{t('reviews.tag.script')}</span>
                ) : null}
                <RiskBadge risk={item.risk} plain />
              </span>
            </span>
            <span className="what">
              <ReviewSubjectLine review={item} />
            </span>
            <span className="review-q-counts">
              <FindingCounts counts={item.counts} />
            </span>
            <span className="when">
              <Rich
                k={`reviews.by.${item.kind}`}
                values={{ name: <Name>{item.requestedBy.name}</Name> }}
              />
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{formatAt(item.createdAt)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

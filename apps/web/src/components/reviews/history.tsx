import type { ReviewKind } from '@dw/core/review';
import { Link } from '@tanstack/react-router';
import { t } from '@/i18n/t';
import type { ReviewListItem } from '@/lib/reviews';
import { formatAt, kindText, Name, outcomeText, ReviewSubjectLine, RiskBadge } from './format.tsx';

const cell = 'border-b px-4 py-2.5 align-top';

/** "Đã xử lý": approved (quick / full), rejected with the reason, and "Đã thay" (design D1). */
export function ReviewHistory({
  items,
  kind,
}: {
  items: readonly ReviewListItem[];
  kind: ReviewKind | null;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card shadow-[var(--shadow-card)]">
      <table className="w-full border-collapse text-sm" aria-label={t('reviews.history.label')}>
        <thead className="bg-canvas text-left text-xs font-semibold text-muted-foreground">
          <tr>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('reviews.history.what')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5 max-[720px]:hidden">
              {t('reviews.history.risk')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5">
              {t('reviews.history.outcome')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5 max-[560px]:hidden">
              {t('reviews.history.by')}
            </th>
            <th scope="col" className="border-b px-4 py-2.5 whitespace-nowrap">
              {t('reviews.history.at')}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className={cell}>
                <span className="block text-xs text-muted-foreground">{kindText(item.kind)}</span>
                <Link
                  to="/reviews/$id"
                  params={{ id: item.id }}
                  search={{ tab: 'done', kind: kind ?? undefined }}
                  className="font-medium text-primary-ink underline-offset-2 [overflow-wrap:anywhere] hover:underline"
                >
                  <ReviewSubjectLine review={item} />
                </Link>
              </td>
              <td className={`${cell} max-[720px]:hidden`}>
                {item.status === 'superseded' ? (
                  '—'
                ) : (
                  <RiskBadge risk={item.finalRisk ?? item.risk} plain />
                )}
              </td>
              <td className={cell}>
                <span className="review-outcome" data-status={item.status}>
                  {outcomeText(item)}
                </span>
                {item.status === 'rejected' && item.rejectReason ? (
                  <q className="mt-1 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {item.rejectReason}
                  </q>
                ) : null}
                {item.status === 'superseded' ? (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {t('reviews.supersededNote')}
                  </span>
                ) : null}
              </td>
              <td className={`${cell} max-[560px]:hidden`}>
                {item.decidedBy ? <Name>{item.decidedBy.name}</Name> : '—'}
              </td>
              <td className={`${cell} whitespace-nowrap tabular-nums`}>
                {formatAt(item.decidedAt ?? item.createdAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

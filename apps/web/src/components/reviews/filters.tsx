import { REVIEW_KINDS, type ReviewKind } from '@dw/core/review';
import { Link } from '@tanstack/react-router';
import { t } from '@/i18n/t';
import type { ReviewTab } from '@/lib/reviews';
import { kindText } from './format.tsx';

const chip =
  'inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold whitespace-nowrap no-underline transition-colors';

/** Đang chờ / Đã xử lý tabs (the pending count for deciders) and the kind chips (design D1). */
export function ReviewTabs({
  tab,
  kind,
  pendingCount,
}: {
  tab: ReviewTab;
  kind: ReviewKind | null;
  pendingCount: number | null;
}) {
  return (
    <nav aria-label={t('reviews.tabs.label')} className="mb-4 flex gap-1 overflow-x-auto border-b">
      {(['pending', 'done'] as const).map((value) => (
        <Link
          key={value}
          to="/reviews"
          search={{ tab: value, kind: kind ?? undefined }}
          aria-current={value === tab ? 'page' : undefined}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap no-underline ${value === tab ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
        >
          {t(`reviews.tab.${value}`)}
          {value === 'pending' && pendingCount ? (
            <span className="rounded-full bg-primary-soft px-1.5 text-[0.6875rem] font-bold text-primary-ink tabular-nums">
              {pendingCount}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

export function ReviewKindFilter({ tab, kind }: { tab: ReviewTab; kind: ReviewKind | null }) {
  const options: readonly (ReviewKind | null)[] = [null, ...REVIEW_KINDS];
  return (
    <nav aria-label={t('reviews.filter.label')} className="mb-4 flex flex-wrap gap-2">
      {options.map((value) => {
        const active = value === kind;
        return (
          <Link
            key={value ?? 'all'}
            to="/reviews"
            search={{ tab, kind: value ?? undefined }}
            aria-current={active ? 'true' : undefined}
            className={`${chip} ${active ? 'border-primary bg-primary-soft text-primary-ink' : 'bg-background text-muted-foreground hover:border-border-strong hover:text-foreground'}`}
          >
            {value ? kindText(value) : t('reviews.filter.all')}
          </Link>
        );
      })}
    </nav>
  );
}

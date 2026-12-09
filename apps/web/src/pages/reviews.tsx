import { can } from '@dw/core/permissions';
import type { ReviewKind } from '@dw/core/review';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { ReviewDetailView, type ReviewPart } from '@/components/reviews/detail';
import { ReviewKindFilter, ReviewTabs } from '@/components/reviews/filters';
import { ReviewHistory } from '@/components/reviews/history';
import { ReviewQueue } from '@/components/reviews/queue';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  fetchMoreReviews,
  pendingCountQuery,
  type ReviewListItem,
  type ReviewTab,
  reviewDetailQuery,
  reviewListQuery,
} from '@/lib/reviews';

type Audience = 'decider' | 'manager' | 'member';

function audienceOf(me: SignedInMe): Audience {
  if (can(me.member.role, 'review.decide') !== false) return 'decider';
  return me.member.role === 'manager' ? 'manager' : 'member';
}

/** Kiểm duyệt (docs/design/screens/review.html, spec review-screen, design D1). */
export function ReviewsPage({
  me,
  tab,
  kind,
  id,
  part = 'findings',
}: {
  me: SignedInMe;
  tab: ReviewTab;
  kind: ReviewKind | null;
  id?: string;
  /** Open part of a review with scripts (`?part=`). */
  part?: ReviewPart;
}) {
  const audience = audienceOf(me);
  const count = useQuery({ ...pendingCountQuery, enabled: audience === 'decider' });
  return (
    <div className="max-w-[84rem]">
      <header className="mb-4">
        <h1 className="text-[length:var(--text-title)] leading-tight font-bold tracking-[-0.02em]">
          {t('reviews.title')}
        </h1>
        <p className="mt-1.5 max-w-[64ch] text-sm text-muted-foreground">
          {t(`reviews.lead.${audience}`)}
        </p>
      </header>
      <ReviewTabs tab={tab} kind={kind} pendingCount={count.data ?? null} />
      <ReviewKindFilter tab={tab} kind={kind} />
      <TabContent
        key={`${tab}-${kind ?? 'all'}`}
        tab={tab}
        kind={kind}
        id={id ?? null}
        audience={audience}
        part={part}
      />
    </div>
  );
}

function TabContent({
  tab,
  kind,
  id,
  audience,
  part,
}: {
  tab: ReviewTab;
  kind: ReviewKind | null;
  id: string | null;
  audience: Audience;
  part: ReviewPart;
}) {
  const list = useQuery(reviewListQuery(tab, kind));
  // Pages from "Xem thêm" belong to one fetch of the first page: when the list refetches
  // (after a decision, say) they are dropped, so a decided review does not linger.
  const [more, setMore] = useState<{ at: number; items: readonly ReviewListItem[] }>({
    at: 0,
    items: [],
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);

  if (list.isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (list.error) {
    return (
      <Callout tone="danger" role="alert">
        {apiErrorMessage(list.error)}
      </Callout>
    );
  }

  const fetchedAt = list.dataUpdatedAt;
  const extra = more.at === fetchedAt ? more.items : [];
  const items = [...list.data.reviews, ...extra].filter(
    (item, index, all) => all.findIndex((other) => other.id === item.id) === index,
  );
  const hasMore = list.data.total > items.length;

  async function loadMore() {
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchMoreReviews(tab, kind, items.length);
      setMore((current) => ({
        at: fetchedAt,
        items: current.at === fetchedAt ? [...current.items, ...page.reviews] : page.reviews,
      }));
    } catch (error) {
      setMoreError(error);
    } finally {
      setLoadingMore(false);
    }
  }

  const moreButton = hasMore ? (
    <div className="mt-3 grid justify-items-start gap-2">
      {moreError ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(moreError)}
        </Callout>
      ) : null}
      <Button type="button" variant="outline" disabled={loadingMore} onClick={loadMore}>
        {loadingMore ? <Spinner /> : null}
        {t('reviews.more')}
      </Button>
    </div>
  ) : null;

  if (tab === 'done' && id) {
    return (
      <div className="grid max-w-[52rem] gap-3">
        <BackLink tab={tab} kind={kind} always />
        <Detail id={id} part={part} />
      </div>
    );
  }
  if (items.length === 0 && !id) return <Empty tab={tab} audience={audience} />;
  if (tab === 'done') {
    return (
      <>
        <ReviewHistory items={items} kind={kind} />
        {moreButton}
      </>
    );
  }
  const selected = id ?? items[0]?.id ?? null;
  return (
    <div className="inbox review-inbox" data-open={id ? '' : undefined}>
      <div>
        <ReviewQueue items={items} kind={kind} currentId={selected} />
        {moreButton}
      </div>
      <div className="inbox-detail grid gap-3">
        {id ? <BackLink tab={tab} kind={kind} /> : null}
        {selected ? <Detail id={selected} part={part} /> : null}
      </div>
    </div>
  );
}

function BackLink({
  tab,
  kind,
  always = false,
}: {
  tab: ReviewTab;
  kind: ReviewKind | null;
  always?: boolean;
}) {
  return (
    <Link
      to="/reviews"
      search={{ tab, kind: kind ?? undefined }}
      className={`inline-flex items-center gap-1.5 justify-self-start text-sm font-medium text-primary-ink no-underline hover:underline ${always ? '' : 'inbox-back'}`}
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('reviews.back')}
    </Link>
  );
}

function Detail({ id, part }: { id: string; part: ReviewPart }) {
  const { data, error, isPending } = useQuery(reviewDetailQuery(id));
  const navigate = useNavigate();
  // The part goes into the URL of this review (the first one of the queue has no id yet).
  const onPart = (next: ReviewPart) =>
    void navigate({
      to: '/reviews/$id',
      params: { id },
      search: (prev: Record<string, unknown>) => ({ ...prev, part: next }),
      replace: true,
    });
  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    const missing = error instanceof ApiError && error.status === 404;
    return missing ? (
      <section className="grid gap-1.5 rounded-xl border bg-card px-6 py-10 text-center shadow-[var(--shadow-card)]">
        <h2 className="text-lg font-semibold">{t('reviews.notFound')}</h2>
        <p className="text-sm text-muted-foreground">{t('reviews.notFound.body')}</p>
      </section>
    ) : (
      <Callout tone="danger">{apiErrorMessage(error)}</Callout>
    );
  }
  return <ReviewDetailView key={data.id} detail={data} part={part} onPart={onPart} />;
}

function Empty({ tab, audience }: { tab: ReviewTab; audience: Audience }) {
  return (
    <section
      aria-labelledby="reviews-empty"
      className="grid justify-items-center gap-3 rounded-xl border bg-card px-6 py-16 text-center shadow-[var(--shadow-card)]"
    >
      <span
        aria-hidden="true"
        className="grid size-16 place-items-center rounded-[30%] bg-success-soft text-success-ink"
      >
        <ShieldCheck className="size-8" />
      </span>
      <h2 id="reviews-empty" className="text-lg font-semibold">
        {t(tab === 'pending' ? 'reviews.empty.pending.title' : 'reviews.empty.done.title')}
      </h2>
      <p className="max-w-[48ch] text-sm text-muted-foreground">
        {t(tab === 'pending' ? `reviews.empty.pending.${audience}` : 'reviews.empty.done.body')}
      </p>
    </section>
  );
}

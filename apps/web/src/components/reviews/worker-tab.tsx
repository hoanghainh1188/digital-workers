import { can, type Role } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { apiErrorMessage } from '@/lib/form-errors';
import { type WorkerAlert, workerAlertsQuery, workerReviewsQuery } from '@/lib/reviews';
import { formatShortDate } from '@/lib/workers';
import {
  FindingCounts,
  formatAt,
  kindText,
  Name,
  outcomeText,
  ReviewSubjectLine,
  Rich,
  RiskBadge,
} from './format.tsx';
import { ResolveDialog } from './resolve-dialog.tsx';

/** Unresolved alerts of a worker: the dot on the tab (design D8). */
export function useOpenAlertCount(workerId: string): number {
  const { data } = useQuery(workerAlertsQuery(workerId));
  return data?.alerts.filter((alert) => alert.resolvedAt === null).length ?? 0;
}

/**
 * "Kiểm duyệt & cảnh báo" on the worker profile (design D8, spec worker-monitoring): the
 * worker's alerts (no pause button: an alert never stops the worker) and its reviews.
 */
export function WorkerReviewsTab({
  worker,
  role,
}: {
  worker: { readonly id: string; readonly name: string };
  role: Role;
}) {
  return (
    <div className="grid items-start gap-5 min-[1025px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <AlertsSection worker={worker} canResolve={can(role, 'alert.resolve') !== false} />
      <WorkerReviewList worker={worker} />
    </div>
  );
}

function AlertsSection({
  worker,
  canResolve,
}: {
  worker: { readonly id: string; readonly name: string };
  canResolve: boolean;
}) {
  const { data, error, isPending } = useQuery(workerAlertsQuery(worker.id));
  return (
    <section aria-labelledby="alerts-title" className="grid gap-3">
      <Callout tone="info">
        <p>
          <Rich k="alerts.notice" values={{ name: <Name>{worker.name}</Name> }} />
        </p>
        <p className="text-xs">{t('alerts.who')}</p>
      </Callout>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="alerts-title" className="text-base font-semibold">
          {t('alerts.title')}
        </h2>
        <span className="text-xs text-muted-foreground">{t('alerts.lead')}</span>
      </div>
      {isPending ? <p className="text-sm text-muted-foreground">{t('app.loading')}</p> : null}
      {error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(error)}
        </Callout>
      ) : null}
      {data && data.alerts.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('alerts.empty')}</p>
      ) : null}
      {data && data.alerts.length > 0 ? (
        <ul className="grid gap-2.5" aria-labelledby="alerts-title">
          {data.alerts.map((alert) => (
            <li key={alert.id}>
              <AlertCard alert={alert} canResolve={canResolve} />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function AlertCard({ alert, canResolve }: { alert: WorkerAlert; canResolve: boolean }) {
  const [open, setOpen] = useState(false);
  const resolved = alert.resolvedAt !== null;
  const day = formatShortDate(alert.day);
  return (
    <article className="alert-card" data-resolved={resolved ? '' : undefined}>
      <h3 className="text-sm font-semibold">{alert.title}</h3>
      <p className="text-sm">{alert.sentence}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{formatAt(alert.createdAt)}</p>
      {resolved && alert.resolvedAt ? (
        <p className="text-xs text-muted-foreground">
          <Rich
            k="alerts.resolved"
            values={{
              name: <Name>{alert.resolvedBy?.name}</Name>,
              at: formatAt(alert.resolvedAt),
            }}
          />
          {alert.note ? (
            <>
              {' — '}
              <q className="[overflow-wrap:anywhere]">{alert.note}</q>
            </>
          ) : null}
        </p>
      ) : null}
      {!resolved && canResolve ? (
        <div>
          <Button
            type="button"
            variant="outline"
            className="h-8 px-3"
            onClick={() => setOpen(true)}
          >
            {t('alerts.resolve')}
          </Button>
          <ResolveDialog open={open} onOpenChange={setOpen} alert={alert} day={day} />
        </div>
      ) : null}
    </article>
  );
}

function WorkerReviewList({ worker }: { worker: { readonly id: string; readonly name: string } }) {
  const { data, error, isPending } = useQuery(workerReviewsQuery(worker.id));
  return (
    <section aria-labelledby="worker-reviews-title" className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="worker-reviews-title" className="text-base font-semibold">
          <Rich k="workerReviews.title" values={{ name: <Name>{worker.name}</Name> }} />
        </h2>
        <span className="text-xs text-muted-foreground">{t('workerReviews.lead')}</span>
      </div>
      {isPending ? <p className="text-sm text-muted-foreground">{t('app.loading')}</p> : null}
      {error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(error)}
        </Callout>
      ) : null}
      {data && data.reviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('workerReviews.empty')}</p>
      ) : null}
      {data && data.reviews.length > 0 ? (
        <ul className="grid gap-2" aria-labelledby="worker-reviews-title">
          {data.reviews.map((review) => (
            <li key={review.id}>
              <Link
                to="/reviews/$id"
                params={{ id: review.id }}
                search={{ tab: review.status === 'pending' ? 'pending' : 'done' }}
                className="inbox-q review-q no-underline"
                data-risk={review.status === 'pending' ? review.risk : undefined}
              >
                <span className="review-q-top">
                  <span className="review-kind">{kindText(review.kind)}</span>
                  {review.status === 'pending' ? (
                    <RiskBadge risk={review.risk} plain />
                  ) : (
                    <span className="review-outcome" data-status={review.status}>
                      {outcomeText(review)}
                    </span>
                  )}
                </span>
                <span className="what">
                  <ReviewSubjectLine review={review} />
                </span>
                {review.status === 'pending' ? (
                  <span className="review-q-counts">
                    <FindingCounts counts={review.counts} />
                  </span>
                ) : null}
                <span className="when tabular-nums">
                  {formatShortDate(review.decidedAt ?? review.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function AlertDot({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="ml-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full bg-warning-soft px-1.5 text-[0.6875rem] font-bold text-warning-ink tabular-nums">
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{tf('profile.tab.reviews.count', { count })}</span>
    </span>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, CheckCheck } from 'lucide-react';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { ApprovalDetailView } from '@/components/approvals/detail';
import { ApprovalHistory } from '@/components/approvals/history';
import { ApprovalQueue } from '@/components/approvals/queue';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  type ApprovalListItem,
  approvalCountQuery,
  approvalQuery,
  approvalsQuery,
  fetchMoreApprovals,
  INBOX_BOXES,
  type InboxBox,
} from '@/lib/approvals';
import { apiErrorMessage } from '@/lib/form-errors';

/** Hộp duyệt việc (docs/design/screens/approval-inbox.html, spec approval-inbox). */
export function ApprovalsPage({ me, box, id }: { me: SignedInMe; box: InboxBox; id?: string }) {
  return (
    <div className="max-w-[84rem]">
      <header className="mb-4">
        <h1 className="text-[length:var(--text-title)] leading-tight font-bold tracking-[-0.02em]">
          {t('approvals.title')}
        </h1>
        <p className="mt-1.5 max-w-[60ch] text-sm text-muted-foreground">
          {t('approvals.lead.approver')}
        </p>
      </header>
      <BoxTabs box={box} />
      <BoxContent key={box} me={me} box={box} id={id ?? null} />
    </div>
  );
}

function BoxTabs({ box }: { box: InboxBox }) {
  const { data } = useQuery(approvalCountQuery);
  const count = data?.count ?? 0;
  return (
    <nav
      aria-label={t('approvals.tabs.label')}
      className="mb-5 flex gap-1 overflow-x-auto border-b"
    >
      {INBOX_BOXES.map((value) => (
        <Link
          key={value}
          to="/approvals"
          search={{ box: value }}
          aria-current={value === box ? 'page' : undefined}
          className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm font-medium whitespace-nowrap no-underline ${value === box ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
        >
          {t(`approvals.box.${value}`)}
          {value === 'to_me' && count > 0 ? (
            <span className="rounded-full bg-primary-soft px-1.5 text-[0.6875rem] font-bold text-primary-ink tabular-nums">
              {count}
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}

function BoxContent({ me, box, id }: { me: SignedInMe; box: InboxBox; id: string | null }) {
  const list = useQuery(approvalsQuery(box));
  const [more, setMore] = useState<{ items: ApprovalListItem[]; cursor: string | null } | null>(
    null,
  );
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

  const items = [...list.data.items, ...(more?.items ?? [])].filter(
    (item, index, all) => all.findIndex((other) => other.id === item.id) === index,
  );
  const cursor = more ? more.cursor : list.data.nextCursor;

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchMoreApprovals(box, cursor);
      setMore((current) => ({
        items: [...(current?.items ?? []), ...page.items],
        cursor: page.nextCursor,
      }));
    } catch (error) {
      setMoreError(error);
    } finally {
      setLoadingMore(false);
    }
  }

  const moreButton = cursor ? (
    <div className="mt-3 grid justify-items-start gap-2">
      {moreError ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(moreError)}
        </Callout>
      ) : null}
      <Button type="button" variant="outline" disabled={loadingMore} onClick={loadMore}>
        {loadingMore ? <Spinner /> : null}
        {t('approvals.more')}
      </Button>
    </div>
  ) : null;

  if (box === 'done' && id) {
    return (
      <div className="grid max-w-[52rem] gap-3">
        <BackLink box={box} always />
        <Detail id={id} memberId={me.member.id} />
      </div>
    );
  }
  if (items.length === 0 && !id) return <Empty box={box} />;
  if (box === 'done') {
    return (
      <>
        <ApprovalHistory items={items} />
        {moreButton}
      </>
    );
  }
  const selected = id ?? items[0]?.id ?? null;
  return (
    <div className="inbox" data-open={id ? '' : undefined}>
      <div>
        <ApprovalQueue items={items} box={box} currentId={selected} />
        {moreButton}
      </div>
      <div className="inbox-detail grid gap-3">
        {id ? <BackLink box={box} /> : null}
        {selected ? <Detail id={selected} memberId={me.member.id} /> : null}
      </div>
    </div>
  );
}

function BackLink({ box, always = false }: { box: InboxBox; always?: boolean }) {
  return (
    <Link
      to="/approvals"
      search={{ box }}
      className={`inline-flex items-center gap-1.5 justify-self-start text-sm font-medium text-primary-ink no-underline hover:underline ${always ? '' : 'inbox-back'}`}
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('approvals.back')}
    </Link>
  );
}

function Detail({ id, memberId }: { id: string; memberId: string }) {
  const { data, error, isPending } = useQuery(approvalQuery(id));
  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    return (
      <Callout tone={error instanceof ApiError && error.status === 404 ? 'info' : 'danger'}>
        {error instanceof ApiError && error.status === 404
          ? t('approvals.notFound')
          : apiErrorMessage(error)}
      </Callout>
    );
  }
  return <ApprovalDetailView key={data.id} detail={data} memberId={memberId} />;
}

function Empty({ box }: { box: InboxBox }) {
  return (
    <section
      aria-labelledby="approvals-empty"
      className="grid justify-items-center gap-3 rounded-xl border bg-card px-6 py-16 text-center shadow-[var(--shadow-card)]"
    >
      <span
        aria-hidden="true"
        className="grid size-16 place-items-center rounded-[30%] bg-success-soft text-success-ink"
      >
        <CheckCheck className="size-8" />
      </span>
      <h2 id="approvals-empty" className="text-lg font-semibold">
        {t(`approvals.empty.${box}.title`)}
      </h2>
      <p className="max-w-[44ch] text-sm text-muted-foreground">
        {t(`approvals.empty.${box}.body`)}
      </p>
    </section>
  );
}

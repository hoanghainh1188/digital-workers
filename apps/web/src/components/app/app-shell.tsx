import { can } from '@dw/core/permissions';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  BookOpenCheck,
  Bot,
  Building2,
  CircleDollarSign,
  House,
  Inbox,
  Link2,
  LogOut,
  MessageSquare,
  Plug,
  ReceiptText,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { BrandMark } from '@/components/auth/auth-layout';
import { initials } from '@/components/ui/avatar';
import { RoleBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { approvalCountQuery } from '@/lib/approvals';
import type { Me } from '@/lib/queries';
import { meQuery } from '@/lib/queries';
import { pendingCountQuery } from '@/lib/reviews';
import { useSignOut } from '@/lib/sign-out';
import { cn } from '@/lib/utils';
import { CreditExhaustedBanner } from './credit-banner.tsx';
import { VerifyEmailBanner } from './verify-banner.tsx';

type SignedInMe = Me & { member: NonNullable<Me['member']>; company: NonNullable<Me['company']> };

const navLinkClass =
  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground no-underline transition-colors duration-150 hover:bg-muted hover:text-foreground';
const navActiveClass =
  'bg-primary-soft text-primary-ink hover:bg-primary-soft hover:text-primary-ink';
const navGroupClass =
  'hidden px-2.5 pt-3 pb-1 text-[0.6875rem] font-semibold tracking-[0.06em] text-muted-foreground uppercase min-[901px]:block';

/** App frame with sidebar (from _shared.css .app / .sidebar). */
export function AppShell({
  me,
  children,
  fullBleed = false,
}: {
  me: SignedInMe;
  children: ReactNode;
  /** Web chat: one viewport, no page padding; only the message log scrolls (change 5b D2). */
  fullBleed?: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Leaves only once the server ended the session (0.2 #205).
  const {
    signOut,
    pending: signingOut,
    failureMessage: signOutFailure,
  } = useSignOut({
    after: async () => {
      queryClient.setQueryData(meQuery.queryKey, null);
      await navigate({ to: '/login' });
    },
  });

  return (
    <div
      className={cn(
        'grid min-h-dvh grid-cols-[minmax(0,1fr)] bg-canvas min-[901px]:grid-cols-[15.5rem_minmax(0,1fr)]',
        fullBleed &&
          'h-dvh grid-rows-[auto_minmax(0,1fr)] overflow-hidden min-[901px]:grid-rows-[minmax(0,1fr)]',
      )}
    >
      <aside className="relative flex min-w-0 items-center gap-3 overflow-x-auto border-b bg-background px-4 py-3 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-dvh min-[901px]:flex-col min-[901px]:items-stretch min-[901px]:gap-5 min-[901px]:overflow-visible min-[901px]:border-r min-[901px]:border-b-0 min-[901px]:px-3.5 min-[901px]:py-5">
        <div className="flex items-center gap-2.5 px-2 font-bold tracking-tight whitespace-nowrap">
          <BrandMark />
          <span className="hidden min-[901px]:inline">{t('app.name')}</span>
        </div>
        <div className="hidden items-center gap-2.5 rounded-lg border bg-canvas p-2 text-sm min-[901px]:flex">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[0.7rem] font-semibold text-primary-ink">
            {initials(me.company.name)}
          </span>
          <span className="min-w-0">
            <b className="block truncate font-semibold">{me.company.name}</b>
            <RoleBadge role={me.member.role} className="mt-0.5 h-5" />
          </span>
        </div>
        <nav
          aria-label={t('shell.nav.label')}
          className="flex gap-1 min-[901px]:grid min-[901px]:gap-0.5"
        >
          <h2 className="hidden px-2.5 pb-1 text-[0.6875rem] font-semibold tracking-[0.06em] text-muted-foreground uppercase min-[901px]:block">
            {t('shell.nav.group')}
          </h2>
          <Link
            to="/"
            activeOptions={{ exact: true }}
            className={navLinkClass}
            activeProps={{ className: navActiveClass }}
          >
            <House aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.home')}</span>
          </Link>
          <Link to="/chat" className={navLinkClass} activeProps={{ className: navActiveClass }}>
            <MessageSquare aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.chat')}</span>
          </Link>
          <ApprovalsLink />
          <ReviewsLink showCount={can(me.member.role, 'review.decide') !== false} />
          <Link to="/workers" className={navLinkClass} activeProps={{ className: navActiveClass }}>
            <Bot aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.orgChart')}</span>
          </Link>
          <Link to="/skills" className={navLinkClass} activeProps={{ className: navActiveClass }}>
            <BookOpenCheck aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.skills')}</span>
          </Link>
          <h2 className={navGroupClass}>{t('shell.nav.company')}</h2>
          <Link
            to="/departments"
            className={navLinkClass}
            activeProps={{ className: navActiveClass }}
          >
            <Building2 aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.departments')}</span>
          </Link>
          {/* Nhân viên do not see the Người dùng page (0.2 #038, #068). */}
          {can(me.member.role, 'member.list') === false ? null : (
            <Link to="/users" className={navLinkClass} activeProps={{ className: navActiveClass }}>
              <Users aria-hidden="true" className="size-4.25 shrink-0" />
              <span className="max-[560px]:sr-only">{t('shell.nav.people')}</span>
            </Link>
          )}
          {/* Bảng lương: Owner, Admin and Trưởng phòng (payroll.view, add-payroll-ui D8). */}
          {can(me.member.role, 'payroll.view') === false ? null : (
            <Link
              to="/payroll"
              className={navLinkClass}
              activeProps={{ className: navActiveClass }}
            >
              <ReceiptText aria-hidden="true" className="size-4.25 shrink-0" />
              <span className="max-[560px]:sr-only">{t('shell.nav.payroll')}</span>
            </Link>
          )}
          {/* Credit: Owner and Admin only (credit.view); others never see the item. */}
          {can(me.member.role, 'credit.view') === false ? null : (
            <Link to="/credit" className={navLinkClass} activeProps={{ className: navActiveClass }}>
              <CircleDollarSign aria-hidden="true" className="size-4.25 shrink-0" />
              <span className="max-[560px]:sr-only">{t('shell.nav.credit')}</span>
            </Link>
          )}
          {/* Connector: Owner and Admin only (connector.manage, design D11). */}
          {can(me.member.role, 'connector.manage') === false ? null : (
            <Link
              to="/connectors"
              className={navLinkClass}
              activeProps={{ className: navActiveClass }}
            >
              <Plug aria-hidden="true" className="size-4.25 shrink-0" />
              <span className="max-[560px]:sr-only">{t('shell.nav.connectors')}</span>
            </Link>
          )}
          {/* Của tôi: every role links its own chat accounts (change add-channel-telegram-ui D5). */}
          <h2 className={navGroupClass}>{t('shell.nav.mine')}</h2>
          <Link
            to="/chat-accounts"
            className={navLinkClass}
            activeProps={{ className: navActiveClass }}
          >
            <Link2 aria-hidden="true" className="size-4.25 shrink-0" />
            <span className="max-[560px]:sr-only">{t('shell.nav.chatAccounts')}</span>
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-2.5 text-sm min-[901px]:mt-auto min-[901px]:ml-0 min-[901px]:p-2">
          <span className="hidden size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary-ink min-[901px]:grid">
            {initials(me.user.name)}
          </span>
          <span className="hidden min-w-0 flex-1 min-[901px]:block">
            <b className="block truncate font-semibold">{me.user.name}</b>
            <small className="block truncate text-xs text-muted-foreground">{me.user.email}</small>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t('shell.signOut')}
            title={t('shell.signOut')}
            onClick={signOut}
            disabled={signingOut}
          >
            <LogOut />
          </Button>
        </div>
      </aside>
      <div className={cn('min-w-0', fullBleed && 'flex min-h-0 flex-col')}>
        {signOutFailure ? (
          <Callout tone="danger" role="alert" className="rounded-none">
            {t(signOutFailure)}
          </Callout>
        ) : null}
        {me.credit?.exhausted ? (
          <CreditExhaustedBanner showLink={can(me.member.role, 'credit.view') !== false} />
        ) : null}
        {me.user.emailVerified ? null : <VerifyEmailBanner email={me.user.email} />}
        {fullBleed ? (
          <main className="min-h-0 w-full flex-1">{children}</main>
        ) : (
          <main className="w-full max-w-[76rem] px-[clamp(1rem,0.5rem+3vw,3rem)] pt-[clamp(1.25rem,1rem+2vw,2.5rem)] pb-16">
            {children}
          </main>
        )}
      </div>
    </div>
  );
}

/** "Hộp duyệt việc" with the number waiting for the viewer, shown when above 0 (spec approval-inbox). */
function ApprovalsLink() {
  const { data } = useQuery(approvalCountQuery);
  const count = data?.count ?? 0;
  return (
    <Link to="/approvals" className={navLinkClass} activeProps={{ className: navActiveClass }}>
      <Inbox aria-hidden="true" className="size-4.25 shrink-0" />
      <span className="max-[560px]:sr-only">{t('shell.nav.approvals')}</span>
      {count > 0 ? (
        <span
          data-testid="approvals-count"
          className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold text-primary-foreground tabular-nums max-[560px]:ml-0"
        >
          <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
          <span className="sr-only">{tf('shell.nav.approvals.count', { count })}</span>
        </span>
      ) : null}
    </Link>
  );
}

/** Kiểm duyệt for every role; the pending count for Owner / Admin only (design D7, #240). */
function ReviewsLink({ showCount }: { showCount: boolean }) {
  const { data } = useQuery({ ...pendingCountQuery, enabled: showCount });
  const count = showCount ? (data ?? 0) : 0;
  return (
    <Link to="/reviews" className={navLinkClass} activeProps={{ className: navActiveClass }}>
      <ShieldCheck aria-hidden="true" className="size-4.25 shrink-0" />
      <span className="max-[560px]:sr-only">{t('shell.nav.reviews')}</span>
      {count > 0 ? (
        <span
          data-testid="reviews-count"
          className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-[0.6875rem] font-semibold text-primary-foreground tabular-nums max-[560px]:ml-0"
        >
          <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
          <span className="sr-only">{tf('shell.nav.reviews.count', { count })}</span>
        </span>
      ) : null}
    </Link>
  );
}

export type { SignedInMe };

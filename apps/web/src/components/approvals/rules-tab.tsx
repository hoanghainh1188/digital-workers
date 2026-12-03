import { can } from '@dw/core/permissions';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Lock, Plus, Send } from 'lucide-react';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { MAX_RULES_PER_WORKER, type RuleView, workerRulesQuery } from '@/lib/approvals';
import { apiErrorMessage } from '@/lib/form-errors';
import { allMembersQuery } from '@/lib/org';
import type { WorkerDetail } from '@/lib/workers';
import { RuleDialog } from './rule-dialog.tsx';

const panel =
  'rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]';

type Open = { kind: 'add' } | { kind: 'edit'; rule: RuleView } | null;

/** Tab "Quy tắc duyệt" of the worker profile (task 8.1, spec approval-rules). */
export function RulesTab({ worker, me }: { worker: WorkerDetail; me: SignedInMe }) {
  const { data, error, isPending } = useQuery(workerRulesQuery(worker.id));
  const [open, setOpen] = useState<Open>(null);
  const listsPeople = can(me.member.role, 'member.list') !== false;
  const members = useQuery({
    ...allMembersQuery,
    enabled: listsPeople && Boolean(data?.canManage),
  });

  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    return (
      <Callout tone="danger" role="alert">
        {apiErrorMessage(error)}
      </Callout>
    );
  }

  const notYetOfficial = worker.status === 'draft' || worker.status === 'probation';
  const canAdd =
    data.canManage && data.actions.length > 0 && data.rules.length < MAX_RULES_PER_WORKER;
  const activeMembers = members.data?.filter((member) => member.status === 'active') ?? null;

  return (
    <div className="grid items-start gap-5 min-[1025px]:grid-cols-[minmax(0,1.6fr)_minmax(17rem,1fr)]">
      <section aria-labelledby="rules-title" className={panel}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="rules-title" className="font-semibold">
            {t('rules.title')}
          </h2>
          {data.canManage ? (
            canAdd ? (
              <Button
                type="button"
                variant="outline"
                className="h-9"
                onClick={() => setOpen({ kind: 'add' })}
              >
                <Plus aria-hidden="true" />
                {t('rules.add')}
              </Button>
            ) : null
          ) : (
            <span className="text-xs text-muted-foreground">{t('rules.readOnly')}</span>
          )}
        </div>

        {notYetOfficial ? (
          <Callout tone="warning" className="mb-4">
            {tf('rules.probation', { worker: worker.name })}
          </Callout>
        ) : null}

        {data.actions.length === 0 ? (
          <div className="grid gap-1 rounded-lg bg-canvas px-4 py-8 text-center text-sm">
            <b>{t('rules.empty.title')}</b>
            <span className="text-muted-foreground">
              {tf('rules.empty.body', { worker: worker.name })}
            </span>
          </div>
        ) : (
          <ol className="grid gap-2.5" aria-label={t('rules.title')}>
            {data.rules.map((rule) => (
              <li
                key={rule.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3.5 rounded-lg border bg-background px-4 py-3.5 transition-colors hover:border-border-strong max-[560px]:grid-cols-[auto_minmax(0,1fr)]"
              >
                <span
                  aria-hidden="true"
                  className="grid size-9 place-items-center rounded-lg bg-muted text-foreground"
                >
                  <Send className="size-4.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm leading-relaxed">{rule.sentence}</p>
                  {rule.mandatory ? (
                    <span
                      title={t('rules.mandatory.title')}
                      className="mt-1 inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-destructive-ink"
                    >
                      <Lock aria-hidden="true" className="size-3" />
                      {t('rules.mandatory')}
                    </span>
                  ) : null}
                </div>
                {data.canManage ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="max-[560px]:col-start-2 max-[560px]:justify-self-start"
                    aria-label={`${t('rules.edit')}: ${rule.sentence}`}
                    onClick={() => setOpen({ kind: 'edit', rule })}
                  >
                    {t('rules.edit')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ol>
        )}
        <p className="mt-3.5 text-xs text-muted-foreground">{t('rules.note')}</p>
      </section>

      <aside className={panel} aria-labelledby="rules-how">
        <h2 id="rules-how" className="mb-3 font-semibold">
          {t('rules.how.title')}
        </h2>
        <ol className="mb-4 grid gap-3 border-l-2 border-border pl-4 text-sm">
          {(
            [
              ['rules.how.stop', 'rules.how.stop.body'],
              ['rules.how.notify', 'rules.how.notify.body'],
              ['rules.how.remind', 'rules.how.remind.body'],
              ['rules.how.expire', 'rules.how.expire.body'],
            ] as const
          ).map(([title, body]) => (
            <li key={title}>
              <b className="block font-semibold">{tf(title, { worker: worker.name })}</b>
              <small className="text-xs text-muted-foreground">{t(body)}</small>
            </li>
          ))}
        </ol>
        <Button asChild variant="outline" block>
          <Link to="/approvals">{t('rules.how.open')}</Link>
        </Button>
      </aside>

      {open ? (
        <RuleDialog
          open
          onOpenChange={(next) => (next ? null : setOpen(null))}
          worker={worker}
          actions={data.actions}
          rule={open.kind === 'edit' ? open.rule : null}
          members={activeMembers}
        />
      ) : null}
    </div>
  );
}

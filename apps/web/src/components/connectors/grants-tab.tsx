import { draftSheetTitle } from '@dw/core/connectors';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ReviewGateNotice, useReviewGate } from '@/components/reviews/review-gate-notice';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Select } from '@/components/ui/field';
import { isMessageKey, t, tf } from '@/i18n/t';
import {
  connectorErrorMessage,
  GOOGLE_SHEETS,
  GRANT_LEVELS,
  type GrantLevel,
  type GrantView,
  grantableResources,
  levelLabel,
  resourcesQuery,
  useGrantMutation,
  workerGrantsQuery,
} from '@/lib/connectors';
import { EMAIL } from '@/lib/email-connector';
import type { WorkerDetail } from '@/lib/workers';
import { formatShortDate } from '@/lib/workers';
import { panel } from './connection-card.tsx';

type Worker = Pick<WorkerDetail, 'id' | 'name' | 'status'>;

/** Connectors in the order the tab shows them. */
const CONNECTOR_ORDER = [GOOGLE_SHEETS, EMAIL] as const;

export { levelLabel } from '@/lib/connectors';

/** What a level lets the worker do, under its select (design D11). */
export function levelNote(level: GrantLevel, worker: Worker, connectorKey = GOOGLE_SHEETS): string {
  const own = `grants.note.${connectorKey}.${level}`;
  if (isMessageKey(own)) return t(own);
  if (level === 'draft') {
    return tf('grants.note.draft', { sheet: draftSheetTitle(worker.name, worker.id) });
  }
  return t(level === 'write' ? 'grants.note.write' : 'grants.note.read');
}

/**
 * Tab "Quyền dữ liệu" of the worker profile (task 7.3, spec worker-grants): the files the
 * worker may use and at what level. Owner / Admin change them; others only read; an
 * offboarded worker shows a banner and nothing to change.
 */
export function GrantsTab({ worker }: { worker: Worker }) {
  const { data, error, isPending } = useQuery(workerGrantsQuery(worker.id));
  const [adding, setAdding] = useState(false);
  const mutation = useGrantMutation(worker.id);
  // Raising an official worker's level may meet a review (202 / 409, design D6).
  const gate = useReviewGate();
  const offboarded = worker.status === 'offboarded';
  const canManage = Boolean(data?.canManage) && !offboarded;

  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    return (
      <Callout tone="danger" role="alert">
        {connectorErrorMessage(error)}
      </Callout>
    );
  }

  return (
    <section aria-labelledby="grants-title" className={panel}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="grants-title" className="font-semibold">
            {t('grants.title')}
          </h2>
          <p className="max-w-[70ch] text-sm text-muted-foreground">{t('grants.lead')}</p>
        </div>
        {canManage ? (
          <Button type="button" variant="outline" className="h-9" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            {t('grants.add')}
          </Button>
        ) : offboarded ? null : (
          <span className="text-xs text-muted-foreground">{t('grants.readOnly')}</span>
        )}
      </div>

      {offboarded ? (
        <Callout tone="warning" className="mb-4">
          {tf('grants.offboarded', { worker: worker.name })}
        </Callout>
      ) : null}
      {gate.gate ? (
        <div className="mb-4">
          <ReviewGateNotice gate={gate.gate} />
        </div>
      ) : mutation.isError ? (
        <Callout tone="danger" role="alert" className="mb-4">
          {connectorErrorMessage(mutation.error)}
        </Callout>
      ) : null}

      {data.grants.length === 0 ? (
        offboarded ? null : (
          <div className="grid gap-1 rounded-lg bg-canvas px-4 py-8 text-center text-sm">
            <b>{t('grants.empty')}</b>
            <span className="text-muted-foreground">
              {tf('grants.empty.body', { worker: worker.name })}
            </span>
          </div>
        )
      ) : (
        <div className="grid gap-5">
          {CONNECTOR_ORDER.map((connectorKey) => {
            const grants = data.grants.filter((grant) => grant.connectorKey === connectorKey);
            if (grants.length === 0) return null;
            return (
              <GrantGroup
                key={connectorKey}
                connectorKey={connectorKey}
                grants={grants}
                worker={worker}
                canManage={canManage}
                busy={mutation.isPending}
                onLevel={(resourceId, level) =>
                  mutation.mutate(
                    { kind: 'set', resourceId, level },
                    { onSuccess: (r) => gate.check(r), onError: (e) => gate.check(e) },
                  )
                }
                onRevoke={(resourceId) =>
                  mutation.mutate(
                    { kind: 'revoke', resourceId },
                    { onSuccess: (r) => gate.check(r) },
                  )
                }
              />
            );
          })}
        </div>
      )}

      {adding ? (
        <AddGrantDialog worker={worker} grants={data.grants} onClose={() => setAdding(false)} />
      ) : null}
    </section>
  );
}

function GrantGroup({
  connectorKey,
  grants,
  worker,
  canManage,
  busy,
  onLevel,
  onRevoke,
}: {
  connectorKey: string;
  grants: readonly GrantView[];
  worker: Worker;
  canManage: boolean;
  busy: boolean;
  onLevel: (resourceId: string, level: GrantLevel) => void;
  onRevoke: (resourceId: string) => void;
}) {
  const headingId = `grants-${connectorKey}`;
  return (
    <section aria-labelledby={headingId}>
      <h3 id={headingId} className="mb-1 text-sm font-semibold">
        {t(`grants.group.${connectorKey}` as 'grants.group.email')}
      </h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="py-2 pr-3 font-medium">
                {t(`grants.resource.${connectorKey}` as 'grants.resource.email')}
              </th>
              <th scope="col" className="py-2 pr-3 font-medium">
                {t('grants.level')}
              </th>
              <th scope="col" className="py-2 pr-3 font-medium max-[640px]:hidden">
                {t('grants.grantedBy')}
              </th>
              <th scope="col" className="py-2 pr-3 font-medium max-[640px]:hidden">
                {t('grants.updatedAt')}
              </th>
              {canManage ? (
                <th scope="col" className="py-2 max-[640px]:hidden">
                  <span className="sr-only">{t('grants.revoke')}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {grants.map((grant) => (
              <GrantRow
                key={grant.resourceId}
                grant={grant}
                worker={worker}
                canManage={canManage}
                busy={busy}
                onLevel={(level) => onLevel(grant.resourceId, level)}
                onRevoke={() => onRevoke(grant.resourceId)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function GrantRow({
  grant,
  worker,
  canManage,
  busy,
  onLevel,
  onRevoke,
}: {
  grant: GrantView;
  worker: Worker;
  canManage: boolean;
  busy: boolean;
  onLevel: (level: GrantLevel) => void;
  onRevoke: () => void;
}) {
  const noteId = `grant-note-${grant.resourceId}`;
  return (
    <tr className="border-b align-top last:border-b-0">
      <th scope="row" className="py-3 pr-3 text-left font-medium">
        {grant.title}
        <small className="block text-xs font-normal text-muted-foreground min-[641px]:hidden">
          {grant.grantedByName ?? '—'} · {formatShortDate(grant.updatedAt)}
        </small>
      </th>
      <td className="py-3 pr-3">
        {canManage ? (
          <div className="grid max-w-[16rem] min-w-[8.5rem] gap-1">
            <Select
              aria-label={tf('grants.level.label', { title: grant.title })}
              aria-describedby={noteId}
              className="h-9 text-sm"
              value={grant.level}
              disabled={busy}
              onChange={(event) => onLevel(event.target.value as GrantLevel)}
            >
              {GRANT_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {levelLabel(level, grant.connectorKey)}
                </option>
              ))}
            </Select>
            <small
              id={noteId}
              className={
                grant.level === 'write'
                  ? 'text-xs font-medium text-destructive-ink'
                  : 'text-xs text-muted-foreground'
              }
            >
              {levelNote(grant.level, worker, grant.connectorKey)}
            </small>
            <Button
              type="button"
              variant="ghost"
              className="h-8 justify-self-start px-2 min-[641px]:hidden"
              disabled={busy}
              aria-label={tf('grants.revoke.label', { title: grant.title })}
              onClick={onRevoke}
            >
              {t('grants.revoke')}
            </Button>
          </div>
        ) : (
          levelLabel(grant.level, grant.connectorKey)
        )}
      </td>
      <td className="py-3 pr-3 text-muted-foreground max-[640px]:hidden">
        {grant.grantedByName ?? '—'}
      </td>
      <td className="py-3 pr-3 text-muted-foreground tabular-nums max-[640px]:hidden">
        {formatShortDate(grant.updatedAt)}
      </td>
      {canManage ? (
        <td className="py-3 text-right max-[640px]:hidden">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            aria-label={tf('grants.revoke.label', { title: grant.title })}
            onClick={onRevoke}
          >
            {t('grants.revoke')}
          </Button>
        </td>
      ) : null}
    </tr>
  );
}

function AddGrantDialog({
  worker,
  grants,
  onClose,
}: {
  worker: Worker;
  grants: readonly GrantView[];
  onClose: () => void;
}) {
  const sheets = useQuery(resourcesQuery(GOOGLE_SHEETS));
  const email = useQuery(resourcesQuery(EMAIL));
  const resources = {
    isPending: sheets.isPending || email.isPending,
    isError: sheets.isError || email.isError,
    error: sheets.error ?? email.error,
    data:
      sheets.data && email.data
        ? { resources: [...sheets.data.resources, ...email.data.resources] }
        : undefined,
  };
  const groups = [
    {
      connectorKey: GOOGLE_SHEETS,
      offered: grantableResources(sheets.data?.resources ?? [], grants),
    },
    { connectorKey: EMAIL, offered: grantableResources(email.data?.resources ?? [], grants) },
  ].filter((group) => group.offered.length > 0);
  const offered = groups.flatMap((group) => group.offered);
  const [resourceId, setResourceId] = useState('');
  const [level, setLevel] = useState<GrantLevel>('read');
  const mutation = useGrantMutation(worker.id);
  const gate = useReviewGate();
  const chosen = resourceId || offered[0]?.id || '';
  const chosenKey =
    groups.find((group) => group.offered.some((resource) => resource.id === chosen))
      ?.connectorKey ?? GOOGLE_SHEETS;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!chosen) return;
    mutation.mutate(
      { kind: 'set', resourceId: chosen, level },
      {
        onSuccess: (result) => {
          if (!gate.check(result)) onClose();
        },
        onError: (error) => gate.check(error),
      },
    );
  };

  const noFiles = resources.data && resources.data.resources.length === 0;
  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? null : onClose())}
      title={t('grants.dialog.title')}
    >
      {resources.isPending ? (
        <p className="text-sm text-muted-foreground">{t('app.loading')}</p>
      ) : noFiles ? (
        <div className="grid gap-3">
          <p className="text-sm">{t('grants.noFiles')}</p>
          <Button asChild variant="outline" className="justify-self-start">
            <Link to="/connectors">{t('grants.noFiles.link')}</Link>
          </Button>
        </div>
      ) : offered.length === 0 ? (
        <p className="text-sm">{tf('grants.dialog.none', { worker: worker.name })}</p>
      ) : (
        <form onSubmit={submit} className="grid gap-3.5" aria-busy={mutation.isPending}>
          <Field id="grant-file" label={t('grants.dialog.resource')}>
            {(control) => (
              <Select
                {...control}
                value={chosen}
                onChange={(event) => setResourceId(event.target.value)}
              >
                {groups.map((group) => (
                  <optgroup
                    key={group.connectorKey}
                    label={t(`grants.group.${group.connectorKey}` as 'grants.group.email')}
                  >
                    {group.offered.map((resource) => (
                      <option key={resource.id} value={resource.id}>
                        {resource.title}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            )}
          </Field>
          <Field
            id="grant-level"
            label={t('grants.dialog.level')}
            hint={levelNote(level, worker, chosenKey)}
          >
            {(control) => (
              <Select
                {...control}
                value={level}
                onChange={(event) => setLevel(event.target.value as GrantLevel)}
              >
                {GRANT_LEVELS.map((value) => (
                  <option key={value} value={value}>
                    {levelLabel(value, chosenKey)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {gate.gate ? (
            <ReviewGateNotice gate={gate.gate} />
          ) : mutation.isError ? (
            <Callout tone="danger" role="alert">
              {connectorErrorMessage(mutation.error)}
            </Callout>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('connectors.cancel')}
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? <Spinner /> : null}
              {t('grants.dialog.save')}
            </Button>
          </div>
        </form>
      )}
      {resources.isError ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(resources.error)}
        </Callout>
      ) : null}
    </Dialog>
  );
}

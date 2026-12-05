import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import {
  connectorErrorMessage,
  type ResourceView,
  resourceOptionsQuery,
  resourcesQuery,
  useResourceMutation,
} from '@/lib/connectors';
import { EMAIL, filterOf, parseSenders, wholeMailbox } from '@/lib/email-connector';
import { panel } from './connection-card.tsx';

/** "Mọi người gửi", the one sender, or "3 người gửi". */
function sendersText(resource: ResourceView): string {
  const senders = filterOf(resource.config)?.senders ?? [];
  if (senders.length === 0) return t('connectors.filters.senders.all');
  if (senders.length === 1) return senders[0] ?? '';
  return tf('connectors.filters.senders.count', { count: senders.length });
}

/** "Hộp thư được dùng" (change add-connector-email D11): email filters, add and remove. */
export function FiltersPanel() {
  const { data, error, isPending } = useQuery(resourcesQuery(EMAIL));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ResourceView | null>(null);

  return (
    <section aria-labelledby="filters-title" className={panel}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="filters-title" className="font-semibold">
            {t('connectors.filters.title')}
          </h2>
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            {t('connectors.filters.lead')}
          </p>
        </div>
        <Button type="button" variant="outline" className="h-9" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {t('connectors.filters.add')}
        </Button>
      </div>

      {isPending ? <p className="text-sm text-muted-foreground">{t('app.loading')}</p> : null}
      {error ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(error, EMAIL)}
        </Callout>
      ) : null}
      {data && data.resources.length === 0 ? (
        <div className="grid gap-1 rounded-lg bg-canvas px-4 py-8 text-center text-sm">
          <b>{t('connectors.filters.empty')}</b>
          <span className="text-muted-foreground">{t('connectors.filters.empty.body')}</span>
        </div>
      ) : null}
      {data && data.resources.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t('connectors.filters.name')}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium max-[640px]:hidden">
                  {t('connectors.filters.folder')}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium max-[640px]:hidden">
                  {t('connectors.filters.senders')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('connectors.filters.workers')}
                </th>
                <th scope="col" className="py-2">
                  <span className="sr-only">{t('connectors.files.remove')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.resources.map((resource) => {
                const folder = filterOf(resource.config)?.folder ?? '—';
                return (
                  <tr key={resource.id} className="border-b last:border-b-0">
                    <th scope="row" className="py-3 pr-3 text-left font-medium">
                      {resource.title}
                      <small className="block text-xs font-normal text-muted-foreground min-[641px]:hidden">
                        {folder} · {sendersText(resource)}
                      </small>
                    </th>
                    <td className="py-3 pr-3 max-[640px]:hidden">
                      <code className="rounded bg-canvas px-1.5 py-0.5 text-xs">{folder}</code>
                    </td>
                    <td className="py-3 pr-3 text-muted-foreground max-[640px]:hidden">
                      {sendersText(resource)}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">{resource.grantCount}</td>
                    <td className="py-3 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={tf('connectors.filters.remove.label', {
                          title: resource.title,
                        })}
                        onClick={() => setRemoving(resource)}
                      >
                        {t('connectors.files.remove')}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {adding ? <AddFilterDialog onClose={() => setAdding(false)} /> : null}
      {removing ? (
        <RemoveFilterDialog resource={removing} onClose={() => setRemoving(null)} />
      ) : null}
    </section>
  );
}

function AddFilterDialog({ onClose }: { onClose: () => void }) {
  const options = useQuery(resourceOptionsQuery(EMAIL));
  const mutation = useResourceMutation(EMAIL);
  const [name, setName] = useState('');
  const [folder, setFolder] = useState('');
  const [sendersText, setSendersText] = useState('');
  const [confirmWhole, setConfirmWhole] = useState(false);

  const folders = options.data?.options ?? [];
  const chosen = folders.find((option) => option.value === folder) ?? folders[0];
  const { senders, invalid } = parseSenders(sendersText);
  const whole = chosen ? wholeMailbox(chosen.flags, senders) : false;
  const ready =
    name.trim() !== '' && chosen !== undefined && invalid.length === 0 && (!whole || confirmWhole);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !chosen) return;
    mutation.mutate(
      { kind: 'addForm', name: name.trim(), config: { folder: chosen.value, senders } },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? null : onClose())}
      title={t('connectors.filters.add.title')}
      wide
    >
      <form onSubmit={submit} className="grid gap-3.5" aria-busy={mutation.isPending}>
        <Field
          id="filter-name"
          label={t('connectors.filters.add.name')}
          hint={t('connectors.filters.add.name.hint')}
        >
          {(control) => (
            <Input
              {...control}
              maxLength={100}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field id="filter-folder" label={t('connectors.filters.add.folder')}>
          {(control) =>
            options.isPending ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t('connectors.filters.add.loadingFolders')}
              </p>
            ) : (
              <Select
                {...control}
                value={chosen?.value ?? ''}
                disabled={folders.length === 0}
                onChange={(event) => {
                  setFolder(event.target.value);
                  setConfirmWhole(false);
                }}
              >
                {folders.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )
          }
        </Field>
        <Field
          id="filter-senders"
          label={t('connectors.filters.add.senders')}
          hint={t('connectors.filters.add.senders.hint')}
          error={
            invalid.length
              ? tf('connectors.filters.add.invalid', { entries: invalid.join(', ') })
              : undefined
          }
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              spellCheck={false}
              autoComplete="off"
              value={sendersText}
              placeholder="@minhphat.vn"
              onChange={(event) => {
                setSendersText(event.target.value);
                setConfirmWhole(false);
              }}
            />
          )}
        </Field>
        <p className="text-xs text-muted-foreground">{t('connectors.filters.add.spoof')}</p>
        {whole ? (
          <Callout tone="warning" role="status">
            <span className="block font-medium">{t('connectors.filters.add.whole')}</span>
            <label className="mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-warning-ink)]"
                checked={confirmWhole}
                onChange={(event) => setConfirmWhole(event.target.checked)}
              />
              {t('connectors.filters.add.whole.confirm')}
            </label>
          </Callout>
        ) : null}
        {options.isError ? (
          <Callout tone="danger" role="alert">
            {connectorErrorMessage(options.error, EMAIL)}
          </Callout>
        ) : null}
        {mutation.isError ? (
          <Callout tone="danger" role="alert">
            {connectorErrorMessage(mutation.error, EMAIL)}
          </Callout>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('connectors.cancel')}
          </Button>
          <Button type="submit" disabled={mutation.isPending || !ready}>
            {mutation.isPending ? <Spinner /> : null}
            {t('connectors.filters.add.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveFilterDialog({
  resource,
  onClose,
}: {
  resource: ResourceView;
  onClose: () => void;
}) {
  const mutation = useResourceMutation(EMAIL);
  return (
    <Dialog
      open
      role="alertdialog"
      onOpenChange={(open) => (open ? null : onClose())}
      title={tf('connectors.filters.remove.title', { title: resource.title })}
      description={tf('connectors.filters.remove.body', { count: resource.grantCount })}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('connectors.cancel')}
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate({ kind: 'remove', id: resource.id }, { onSuccess: onClose })
            }
          >
            {mutation.isPending ? <Spinner /> : null}
            {t('connectors.files.remove')}
          </Button>
        </>
      }
    >
      {mutation.isError ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(mutation.error, EMAIL)}
        </Callout>
      ) : null}
    </Dialog>
  );
}

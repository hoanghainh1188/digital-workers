import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  type ConnectorView,
  connectorErrorMessage,
  type ResourceView,
  resourcesQuery,
  serviceAccountEmail,
  sharedWith,
  useResourceMutation,
} from '@/lib/connectors';
import { formatShortDate } from '@/lib/workers';
import { panel } from './connection-card.tsx';
import { CopyButton } from './copy-button.tsx';

/** "File được dùng" of a connected connector (design D11): list, add by link, remove. */
export function FilesPanel({ connector }: { connector: ConnectorView }) {
  const { data, error, isPending } = useQuery(resourcesQuery(connector.key));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ResourceView | null>(null);
  const email = serviceAccountEmail(connector.connection);

  return (
    <section aria-labelledby="files-title" className={panel}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="files-title" className="font-semibold">
            {t('connectors.files.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('connectors.files.lead')}</p>
        </div>
        <Button type="button" variant="outline" className="h-9" onClick={() => setAdding(true)}>
          <Plus aria-hidden="true" />
          {t('connectors.files.add')}
        </Button>
      </div>

      {isPending ? <p className="text-sm text-muted-foreground">{t('app.loading')}</p> : null}
      {error ? (
        <Callout tone="danger" role="alert">
          {connectorErrorMessage(error)}
        </Callout>
      ) : null}
      {data && data.resources.length === 0 ? (
        <div className="grid gap-1 rounded-lg bg-canvas px-4 py-8 text-center text-sm">
          <b>{t('connectors.files.empty')}</b>
          <span className="text-muted-foreground">{t('connectors.files.empty.body')}</span>
        </div>
      ) : null}
      {data && data.resources.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t('connectors.files.name')}
                </th>
                <th scope="col" className="py-2 pr-3 font-medium max-[640px]:hidden">
                  {t('connectors.files.addedBy')}
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-medium">
                  {t('connectors.files.workers')}
                </th>
                <th scope="col" className="py-2">
                  <span className="sr-only">{t('connectors.files.remove')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.resources.map((resource) => (
                <tr key={resource.id} className="border-b last:border-b-0">
                  <th scope="row" className="py-3 pr-3 text-left font-medium">
                    {resource.title}
                    <small className="block text-xs font-normal text-muted-foreground min-[641px]:hidden">
                      {resource.addedByName ?? '—'} · {formatShortDate(resource.createdAt)}
                    </small>
                  </th>
                  <td className="py-3 pr-3 text-muted-foreground max-[640px]:hidden">
                    {resource.addedByName ?? '—'}
                    <small className="block text-xs">{formatShortDate(resource.createdAt)}</small>
                  </td>
                  <td className="py-3 pr-3 text-right tabular-nums">{resource.grantCount}</td>
                  <td className="py-3 text-right">
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={tf('connectors.files.remove.label', { title: resource.title })}
                      onClick={() => setRemoving(resource)}
                    >
                      {t('connectors.files.remove')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {adding ? (
        <AddFileDialog
          connectorKey={connector.key}
          email={email}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {removing ? (
        <RemoveFileDialog
          connectorKey={connector.key}
          resource={removing}
          onClose={() => setRemoving(null)}
        />
      ) : null}
    </section>
  );
}

function AddFileDialog({
  connectorKey,
  email,
  onClose,
}: {
  connectorKey: string;
  email: string;
  onClose: () => void;
}) {
  const [link, setLink] = useState('');
  const mutation = useResourceMutation(connectorKey);
  const notSharedEmail =
    mutation.error instanceof ApiError && mutation.error.code === 'NOT_SHARED'
      ? sharedWith(mutation.error.info)
      : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!link.trim()) return;
    mutation.mutate({ kind: 'add', link: link.trim() }, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? null : onClose())}
      title={t('connectors.files.add.title')}
      description={tf('connectors.files.add.body', { email })}
    >
      <form onSubmit={submit} className="grid gap-3.5" aria-busy={mutation.isPending}>
        <Field
          id="file-link"
          label={t('connectors.files.link')}
          hint={t('connectors.files.link.hint')}
        >
          {(control) => (
            <Input
              {...control}
              type="url"
              inputMode="url"
              autoComplete="off"
              value={link}
              onChange={(event) => setLink(event.target.value)}
            />
          )}
        </Field>
        {mutation.isError ? (
          <Callout tone="danger" role="alert">
            <span className="block">{connectorErrorMessage(mutation.error)}</span>
            {notSharedEmail ? (
              <span className="mt-2 block">
                <CopyButton value={notSharedEmail} label={t('connectors.email')} />
              </span>
            ) : null}
          </Callout>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('connectors.cancel')}
          </Button>
          <Button type="submit" disabled={mutation.isPending || !link.trim()}>
            {mutation.isPending ? <Spinner /> : null}
            {t('connectors.files.add.save')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RemoveFileDialog({
  connectorKey,
  resource,
  onClose,
}: {
  connectorKey: string;
  resource: ResourceView;
  onClose: () => void;
}) {
  const mutation = useResourceMutation(connectorKey);
  return (
    <Dialog
      open
      role="alertdialog"
      onOpenChange={(open) => (open ? null : onClose())}
      title={tf('connectors.files.remove.title', { title: resource.title })}
      description={tf('connectors.files.remove.body', { count: resource.grantCount })}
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
          {connectorErrorMessage(mutation.error)}
        </Callout>
      ) : null}
    </Dialog>
  );
}

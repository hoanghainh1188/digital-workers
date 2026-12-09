import { Link } from '@tanstack/react-router';
import { FileDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import { fetchRunFile, type RunFile, saveFile } from '@/lib/run-files';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'done'; readonly file: RunFile }
  | { readonly kind: 'expired' | 'not_found' | 'error' };

/**
 * Landing page of a download link sent in chat (change add-skill-scripts D8): the route
 * already made sure the user is signed in, this fetches the file with the session cookie
 * and hands it to the browser, or says in Vietnamese why it cannot.
 */
export function RunFileDownload({ runId, fileId }: { runId: string; fileId: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const started = useRef(false);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const file = await fetchRunFile(runId, fileId);
      saveFile(file);
      setState({ kind: 'done', file });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'file_expired') setState({ kind: 'expired' });
      else if (error instanceof ApiError && error.status === 404) setState({ kind: 'not_found' });
      else setState({ kind: 'error' });
    }
  }, [runId, fileId]);

  useEffect(() => {
    // Once per mount: React's dev double-run must not download the file twice.
    if (started.current) return;
    started.current = true;
    void load();
  }, [load]);

  return (
    <section className="mx-auto grid max-w-md justify-items-center gap-4 py-16 text-center">
      <span className="grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary-ink">
        <FileDown aria-hidden="true" className="size-7" />
      </span>
      <p className="text-xs font-semibold tracking-[0.06em] text-primary-ink uppercase">
        {t('files.eyebrow')}
      </p>
      <div aria-live="polite" className="grid w-full justify-items-center gap-4">
        {state.kind === 'loading' ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Spinner />
            {t('files.loading')}
          </p>
        ) : null}
        {state.kind === 'done' ? (
          <>
            <p>{tf('files.done', { name: state.file.filename })}</p>
            <Button variant="outline" onClick={() => saveFile(state.file)}>
              {t('files.again')}
            </Button>
          </>
        ) : null}
        {state.kind === 'expired' || state.kind === 'not_found' || state.kind === 'error' ? (
          <>
            <Callout tone={state.kind === 'error' ? 'danger' : 'warning'} role="alert">
              {t(
                state.kind === 'expired'
                  ? 'files.expired'
                  : state.kind === 'not_found'
                    ? 'files.notFound'
                    : 'files.error',
              )}
            </Callout>
            {state.kind === 'error' ? (
              <Button onClick={() => void load()}>{t('files.again')}</Button>
            ) : (
              <Button asChild variant="outline">
                <Link to="/">{t('files.home')}</Link>
              </Button>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}

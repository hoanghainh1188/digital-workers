import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Avatar } from '@/components/ui/avatar';
import { Button, Spinner } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  accountHandle,
  channelErrorKey,
  LINK_CODE_LENGTH,
  type LinkPreview,
  linkAccount,
  linkKeys,
  normalizeCodeInput,
  previewLink,
} from '@/lib/channels';
import { vnTime } from '@/lib/chat';
import { APP_NAMES } from './linked-accounts.tsx';

/**
 * "Ghép tài khoản mới" (design D5, spec channel-screen "Ghép tài khoản trên web"): type the
 * code → see whose account it is → link. "Không phải tôi" clears the code and calls nothing.
 * After TOO_MANY_ATTEMPTS the button stays off until the page is reloaded (D4).
 */

type Stage = { kind: 'enter' } | { kind: 'preview'; preview: LinkPreview };

/** "Minh Đức Trần · Telegram · @duc" or, for Zalo, "… · bot của An". Pure for tests. */
export function previewLine(preview: LinkPreview): string {
  const parts: string[] = [APP_NAMES[preview.kind]];
  const handle = accountHandle(preview);
  if (handle) parts.push(handle);
  if (preview.kind === 'zalo' && preview.workerName) {
    parts.push(tf('links.preview.zaloBot', { worker: preview.workerName }));
  }
  return parts.join(' · ');
}

export function LinkBox({ memberName }: { memberName: string }) {
  const client = useQueryClient();
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<Stage>({ kind: 'enter' });
  const [error, setError] = useState<string | undefined>();
  const [locked, setLocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  function fail(failure: unknown) {
    const code = failure instanceof ApiError ? failure.code : '';
    if (code === 'TOO_MANY_ATTEMPTS') setLocked(true);
    setError(t(code ? channelErrorKey(code) : 'channels.error.generic'));
    setStage({ kind: 'enter' });
  }

  async function onContinue(event: FormEvent) {
    event.preventDefault();
    if (code.length !== LINK_CODE_LENGTH || busy || locked) return;
    setBusy(true);
    setError(undefined);
    setDone(null);
    try {
      setStage({ kind: 'preview', preview: await previewLink(code) });
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  async function onLink(preview: LinkPreview) {
    setBusy(true);
    try {
      await linkAccount(code);
      setDone(tf('links.linked', { app: APP_NAMES[preview.kind], name: preview.displayName }));
      setCode('');
      setStage({ kind: 'enter' });
      void client.invalidateQueries({ queryKey: linkKeys.mine });
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  }

  function notMe() {
    setCode('');
    setError(undefined);
    setStage({ kind: 'enter' });
  }

  return (
    <section
      className="grid content-start gap-4 rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]"
      aria-labelledby="link-title"
    >
      <h2 id="link-title" className="font-semibold">
        {t('links.new.title')}
      </h2>
      {stage.kind === 'preview' ? (
        <div className="grid gap-4">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-3 rounded-lg bg-canvas p-4 shadow-[inset_0_0_0_1px_var(--border)]">
            <Avatar name={stage.preview.displayName} />
            <div className="min-w-0">
              <b className="block truncate">{stage.preview.displayName}</b>
              <small className="block text-xs text-muted-foreground">
                {previewLine(stage.preview)}
              </small>
            </div>
            <p className="col-span-2 text-sm">
              {tf('links.preview.question', {
                app: APP_NAMES[stage.preview.kind],
                name: memberName,
              })}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={notMe}>
              {t('links.notMe')}
            </Button>
            <Button disabled={busy} onClick={() => onLink(stage.preview)}>
              {busy ? <Spinner /> : null}
              {t('links.link')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {tf('links.preview.expires', {
              time: vnTime(stage.preview.expiresAt),
              app: APP_NAMES[stage.preview.kind],
            })}
          </p>
        </div>
      ) : (
        <ol className="grid gap-3 text-sm">
          <li>
            {t('links.step1')}
            <small className="mt-0.5 block text-xs text-muted-foreground">
              {t('links.step1.hint')}
            </small>
          </li>
          <li>{t('links.step2')}</li>
          <li>
            <form onSubmit={onContinue} autoComplete="off">
              <Field id="link-code" label={t('links.code')} error={error}>
                {(props) => (
                  <div className="flex gap-2 max-[420px]:flex-col">
                    <Input
                      {...props}
                      value={code}
                      onChange={(event) => setCode(normalizeCodeInput(event.target.value))}
                      onPaste={(event) => {
                        event.preventDefault();
                        setCode(normalizeCodeInput(event.clipboardData.getData('text')));
                      }}
                      inputMode="text"
                      autoComplete="one-time-code"
                      autoCapitalize="characters"
                      spellCheck={false}
                      placeholder="K7Q2MZ4X"
                      className="font-mono tracking-[0.2em] uppercase"
                    />
                    <Button
                      type="submit"
                      disabled={busy || locked || code.length !== LINK_CODE_LENGTH}
                    >
                      {busy ? <Spinner /> : null}
                      {t('links.continue')}
                    </Button>
                  </div>
                )}
              </Field>
            </form>
          </li>
        </ol>
      )}
      {done ? (
        <p role="status" className="text-sm text-success-ink">
          {done}
        </p>
      ) : null}
    </section>
  );
}

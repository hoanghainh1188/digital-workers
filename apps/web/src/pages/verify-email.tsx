import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthHeader, AuthLayout } from '@/components/auth/auth-layout';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { forgetMe } from '@/lib/queries';

type State = 'pending' | 'success' | 'used' | 'invalid' | 'network' | 'server';
/** Failures worth another try: no answer, or a 5xx that may have come after the work was done. */
const RETRYABLE: ReadonlySet<State> = new Set(['network', 'server']);

/** Opens from the email link: /verify-email?token=… → asks Better Auth to verify it. */
export function VerifyEmailPage({ token }: { token: string | undefined }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>(token ? 'pending' : 'invalid');
  const started = useRef(false);

  // `retry`: an earlier attempt got no answer or a 5xx, so the server may have verified the
  // email before that answer. "Already used" then means this token's email is verified
  // (design D5): the API checks the token's signature before it says so.
  const verify = useCallback(
    async (retry: boolean) => {
      if (!token) return;
      setState('pending');
      try {
        const response = await fetch(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, {
          credentials: 'same-origin',
        });
        if (response.ok) {
          setState('success');
          forgetMe(queryClient);
          return;
        }
        if (response.status >= 500) {
          setState('server');
          return;
        }
        const body = await response.json().catch(() => null);
        if (body?.code === 'TOKEN_ALREADY_USED') {
          setState(retry ? 'success' : 'used');
          if (retry) forgetMe(queryClient);
          return;
        }
        setState('invalid');
      } catch {
        setState('network');
      }
    },
    [token, queryClient],
  );

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    void verify(false);
  }, [token, verify]);

  return (
    <AuthLayout>
      <AuthHeader eyebrow={t('app.name')} title={t('verify.title')} />
      <div aria-live="polite">
        {state === 'pending' ? <Callout tone="info">{t('verify.pending')}</Callout> : null}
        {state === 'success' ? (
          <Callout tone="info" role="status">
            {t('verify.success')}
          </Callout>
        ) : null}
        {state === 'used' ? <Callout tone="warning">{t('verify.used')}</Callout> : null}
        {state === 'invalid' ? <Callout tone="danger">{t('verify.invalid')}</Callout> : null}
        {RETRYABLE.has(state) ? (
          <Callout tone="danger" role="alert">
            {state === 'server' ? t('app.error.generic') : t('app.error.network')}
          </Callout>
        ) : null}
      </div>
      {RETRYABLE.has(state) ? (
        <Button type="button" size="lg" block onClick={() => void verify(true)}>
          {t('verify.retry')}
        </Button>
      ) : null}
      {state !== 'pending' && !RETRYABLE.has(state) ? (
        <Button asChild size="lg" block>
          <Link to="/">{t('verify.continue')}</Link>
        </Button>
      ) : null}
    </AuthLayout>
  );
}

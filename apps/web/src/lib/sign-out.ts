import { useCallback, useState } from 'react';
import type { MessageKey } from '../i18n/vi.ts';
import { authClient } from './auth-client.ts';
import { type AuthFailure, classifyAuthCall, SIGN_OUT_FAILURE_MESSAGE } from './auth-failure.ts';

export type SignOut = {
  /** Ends the session; runs `after` only once the server confirmed it (0.2 #205). */
  readonly signOut: () => Promise<void>;
  /** Why the last attempt did not end the session; null after a success or before any try. */
  readonly failure: AuthFailure | null;
  /** The message for `failure`, or null. */
  readonly failureMessage: MessageKey | null;
};

/**
 * Shared by every sign-out button (design D2). Each place keeps its own clean-up and
 * navigation in `after`; on a failure the page stays where it is and shows the message.
 */
export function useSignOut({ after }: { after: () => void | Promise<void> }): SignOut {
  const [failure, setFailure] = useState<AuthFailure | null>(null);

  const signOut = useCallback(async () => {
    const outcome = await classifyAuthCall(() => authClient.signOut());
    if (outcome !== 'ok') {
      setFailure(outcome);
      return;
    }
    setFailure(null);
    await after();
  }, [after]);

  return {
    signOut,
    failure,
    failureMessage: failure ? SIGN_OUT_FAILURE_MESSAGE[failure] : null,
  };
}

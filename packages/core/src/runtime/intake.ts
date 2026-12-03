import type { WorkerStatus } from '../workers/lifecycle.ts';
import type { ChatAccess } from './chat-access.ts';
import type { NoticeKind } from './notices.vi.ts';

/** What intake needs to know, read in one transaction (design D5). */
export interface IntakeSnapshot {
  readonly workerStatus: WorkerStatus;
  readonly access: ChatAccess;
  readonly balanceVnd: number;
  readonly monthSpendVnd: number;
  readonly monthlyBudgetVnd: number;
  /**
   * `real`: a chat app (Telegram, Zalo). Only an active (Chính thức) worker takes work there
   * (FR-02-03, 0.2 #146), and refusals become fixed replies: a chat app has no 403
   * (change add-channel-telegram, design D7). Defaults to `web`.
   */
  readonly channel?: ChannelClass;
}

export type ChannelClass = 'web' | 'real';

export type FundsState = 'ok' | 'credit_exhausted' | 'budget_exhausted';

/**
 * Money alone: the company's credit first, then the worker's monthly budget. Shared by
 * intake and by schedules, which check it before the owner's access (change add-schedules D3).
 */
export function fundsState(
  snapshot: Pick<IntakeSnapshot, 'balanceVnd' | 'monthSpendVnd' | 'monthlyBudgetVnd'>,
): FundsState {
  if (snapshot.balanceVnd <= 0) return 'credit_exhausted';
  if (snapshot.monthSpendVnd >= snapshot.monthlyBudgetVnd) return 'budget_exhausted';
  return 'ok';
}

/**
 * - `accept`: the message becomes (part of) a Task;
 * - `notice`: store the message plus a fixed reply, no Task, no cost;
 * - `refuse`: no message at all (403 at the API, `cancelled` in the runner).
 */
export type IntakeDecision =
  | { readonly kind: 'accept' }
  | { readonly kind: 'notice'; readonly notice: NoticeKind }
  | { readonly kind: 'refuse'; readonly access: Exclude<ChatAccess, 'ok'> };

/**
 * Whether a worker takes a message as work (design D5, 0.2 #018, #129, FR-13-04). The
 * order matters: access first (never tell a stranger the worker is suspended), then the
 * worker's state, then money.
 */
export function evaluateIntake(snapshot: IntakeSnapshot): IntakeDecision {
  if (snapshot.channel === 'real') {
    const gate = realChannelGate(snapshot);
    if (gate) return gate;
  } else if (snapshot.access !== 'ok') {
    return { kind: 'refuse', access: snapshot.access };
  }
  if (snapshot.workerStatus === 'suspended') return { kind: 'notice', notice: 'worker_suspended' };
  if (snapshot.workerStatus === 'offboarded') {
    return { kind: 'notice', notice: 'worker_offboarded' };
  }
  const funds = fundsState(snapshot);
  return funds === 'ok' ? { kind: 'accept' } : { kind: 'notice', notice: funds };
}

/**
 * On a chat app: no access → "chưa được giao việc" (still access first, so a member who may
 * not assign work is not told the worker's state); draft / probation → their notice, even
 * for a tester — probation works through web chat only (#146).
 */
function realChannelGate(snapshot: IntakeSnapshot): IntakeDecision | null {
  if (snapshot.access === 'forbidden') return { kind: 'notice', notice: 'not_assigned' };
  if (snapshot.workerStatus === 'draft') return { kind: 'notice', notice: 'worker_draft' };
  if (snapshot.workerStatus === 'probation') {
    return { kind: 'notice', notice: 'worker_probation_web_only' };
  }
  return null;
}

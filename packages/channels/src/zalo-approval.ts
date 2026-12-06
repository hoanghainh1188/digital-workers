import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Approval commands typed to a Zalo bot (change add-channel-zalo-dm design D7): `1 <mã>`
 * asks to approve, `1 <mã> <xác nhận>` approves, `2 <mã>` rejects. The 3-digit confirm code
 * is an HMAC over (Approval, member, 5-minute window): nothing is stored (0.2 #192).
 */

export const ZALO_CONFIRM_WINDOW_MS = 5 * 60 * 1000;
export const ZALO_CONFIRM_FAILURES_PER_HOUR = 10;

// The approval code alphabet has no 0 O 1 I (spec "Mã việc ngắn"); case is ignored.
const COMMAND = /^\s*([12])\s+([A-HJ-NP-Z2-9]{4})(?:\s+(\d{3}))?\s*$/i;

export type ZaloApprovalCommand =
  | { readonly kind: 'ask_approve'; readonly code: string }
  | { readonly kind: 'approve'; readonly code: string; readonly confirm: string }
  | { readonly kind: 'reject'; readonly code: string };

/** The command in `text`, or null when it is an ordinary message. */
export function parseZaloApprovalCommand(text: string): ZaloApprovalCommand | null {
  const match = COMMAND.exec(text);
  if (!match?.[1] || !match[2]) return null;
  const code = match[2].toUpperCase();
  if (match[1] === '2') {
    // `2 <mã> <số>` is not a command: rejecting has no confirm step.
    return match[3] ? null : { kind: 'reject', code };
  }
  return match[3] ? { kind: 'approve', code, confirm: match[3] } : { kind: 'ask_approve', code };
}

/** A key for confirm codes only, derived from the platform master key (ENCRYPTION_KEY). */
export function deriveZaloConfirmKey(masterKey: Buffer): Buffer {
  return createHmac('sha256', masterKey).update('dw:zalo-approval-confirm:v1').digest();
}

function codeForWindow(key: Buffer, approvalId: string, memberId: string, window: number): string {
  const digest = createHmac('sha256', key).update(`${approvalId}|${memberId}|${window}`).digest();
  return String(digest.readUInt32BE(0) % 1000).padStart(3, '0');
}

const windowOf = (atMs: number) => Math.floor(atMs / ZALO_CONFIRM_WINDOW_MS);

/** The confirm code to send now for this Approval and member. */
export function zaloConfirmCode(
  key: Buffer,
  input: { readonly approvalId: string; readonly memberId: string; readonly atMs: number },
): string {
  return codeForWindow(key, input.approvalId, input.memberId, windowOf(input.atMs));
}

/** True when `confirm` is the code of the current or the previous window (5–10 minutes). */
export function zaloConfirmCodeValid(
  key: Buffer,
  input: {
    readonly approvalId: string;
    readonly memberId: string;
    readonly confirm: string;
    readonly atMs: number;
  },
): boolean {
  const given = Buffer.from(input.confirm);
  const now = windowOf(input.atMs);
  let ok = false;
  for (const window of [now, now - 1]) {
    const expected = Buffer.from(codeForWindow(key, input.approvalId, input.memberId, window));
    // Both windows are always compared: the time does not tell which one matched.
    if (expected.length === given.length && timingSafeEqual(expected, given)) ok = true;
  }
  return ok;
}

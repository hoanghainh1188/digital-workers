import { LINK_WRONG_ATTEMPTS_PER_HOUR, linkCodeHash, normalizeLinkCode } from '@dw/core';
import {
  type CompanyTx,
  channelIdentities,
  channelLinkAttempts,
  channelLinkCodes,
  type Database,
  members,
  recordAudit,
  withCompany,
} from '@dw/db';
import { and, count, eq, gt, isNull, sql } from '@dw/db/drizzle';
import type { ChannelQueue } from '@dw/db/queue';

/**
 * Linking a chat-app account to a member with a one-time code (change add-channel-telegram
 * design D5, 0.2 #148, #149). Codes are looked up in the member's own company, so a code of
 * another company is simply "not found". Wrong codes count against the member: 10 an hour,
 * checked before the code itself (so a right code after 10 wrong ones is refused too).
 */

export interface LinkDeps {
  readonly database: Pick<Database, 'db'>;
  readonly channels: ChannelQueue;
}

export interface LinkPreview {
  readonly kind: 'telegram' | 'zalo';
  readonly displayName: string;
  readonly username: string | null;
  readonly expiresAt: string;
}

export interface LinkedAccount {
  readonly id: string;
  readonly kind: 'telegram' | 'zalo';
  readonly displayName: string;
  readonly username: string | null;
  readonly linkedAt: string;
}

export type LinkResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly status: 400; readonly code: 'CODE_INVALID' }
  | { readonly ok: false; readonly status: 409; readonly code: 'ACCOUNT_TAKEN' }
  | { readonly ok: false; readonly status: 429; readonly code: 'TOO_MANY_ATTEMPTS' }
  | { readonly ok: false; readonly status: 404; readonly code: 'NOT_FOUND' };

interface Actor {
  readonly companyId: string;
  readonly memberId: string;
}

const INVALID = { ok: false, status: 400, code: 'CODE_INVALID' } as const;

/**
 * Counts wrong codes in the last hour. Holds a per-member lock until the transaction ends, so
 * parallel tries cannot all read "under 10" before any of them is counted (security review).
 */
async function tooManyWrong(tx: CompanyTx, memberId: string): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${memberId}, 13))`);
  const [row] = await tx
    .select({ n: count() })
    .from(channelLinkAttempts)
    .where(
      and(
        eq(channelLinkAttempts.memberId, memberId),
        eq(channelLinkAttempts.ok, false),
        gt(channelLinkAttempts.attemptedAt, sql`now() - interval '1 hour'`),
      ),
    );
  return (row?.n ?? 0) >= LINK_WRONG_ATTEMPTS_PER_HOUR;
}

/** The valid, unused code typed by the member, locked for this transaction; null if none. */
async function findCode(tx: CompanyTx, typed: string) {
  const code = normalizeLinkCode(typed);
  if (!code) return null;
  const [row] = await tx
    .select()
    .from(channelLinkCodes)
    .where(
      and(
        eq(channelLinkCodes.codeHash, linkCodeHash(code)),
        isNull(channelLinkCodes.usedAt),
        gt(channelLinkCodes.expiresAt, sql`now()`),
      ),
    )
    .for('update');
  return row ?? null;
}

async function wrong(tx: CompanyTx, actor: Actor) {
  await tx
    .insert(channelLinkAttempts)
    .values({ companyId: actor.companyId, memberId: actor.memberId, ok: false });
  return INVALID;
}

/** Shows whose chat account the code belongs to, so the person can confirm it is theirs. */
export async function previewLink(
  deps: Pick<LinkDeps, 'database'>,
  actor: Actor,
  typed: string,
): Promise<LinkResult<LinkPreview>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    if (await tooManyWrong(tx, actor.memberId)) {
      return { ok: false, status: 429, code: 'TOO_MANY_ATTEMPTS' };
    }
    const row = await findCode(tx, typed);
    if (!row) return wrong(tx, actor);
    return {
      ok: true,
      value: {
        kind: row.kind,
        displayName: row.displayName,
        username: row.username,
        expiresAt: row.expiresAt.toISOString(),
      },
    };
  });
}

export async function linkAccount(
  deps: LinkDeps,
  actor: Actor,
  typed: string,
): Promise<LinkResult<LinkedAccount>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    if (await tooManyWrong(tx, actor.memberId)) {
      return { ok: false, status: 429, code: 'TOO_MANY_ATTEMPTS' };
    }
    const code = await findCode(tx, typed);
    if (!code) return wrong(tx, actor);
    const [owner] = await tx
      .select({ id: channelIdentities.id, memberId: channelIdentities.memberId })
      .from(channelIdentities)
      .where(
        and(
          eq(channelIdentities.kind, code.kind),
          eq(channelIdentities.externalUserId, code.externalUserId),
        ),
      );
    if (owner && owner.memberId !== actor.memberId) {
      return { ok: false, status: 409, code: 'ACCOUNT_TAKEN' };
    }
    // A new account replaces the member's old one on this channel (#149).
    await tx
      .delete(channelIdentities)
      .where(
        and(eq(channelIdentities.memberId, actor.memberId), eq(channelIdentities.kind, code.kind)),
      );
    const [identity] = await tx
      .insert(channelIdentities)
      .values({
        companyId: actor.companyId,
        memberId: actor.memberId,
        kind: code.kind,
        externalUserId: code.externalUserId,
        displayName: code.displayName,
        username: code.username,
      })
      .returning();
    if (!identity) throw new Error('identity not stored');
    await tx
      .update(channelLinkCodes)
      .set({ usedAt: sql`now()` })
      .where(eq(channelLinkCodes.id, code.id));
    await tx
      .insert(channelLinkAttempts)
      .values({ companyId: actor.companyId, memberId: actor.memberId, ok: true });
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel_identity.linked',
      targetType: 'member',
      targetId: actor.memberId,
      fields: [code.kind],
    });
    // The bot confirms on the chat app who it was linked to (D5, against tricked links).
    await deps.channels.send(
      {
        kind: 'link_confirmed',
        companyId: actor.companyId,
        identityId: identity.id,
        workerChannelId: code.workerChannelId,
      },
      { tx },
    );
    return { ok: true, value: toAccount(identity) };
  });
}

const toAccount = (row: typeof channelIdentities.$inferSelect): LinkedAccount => ({
  id: row.id,
  kind: row.kind,
  displayName: row.displayName,
  username: row.username,
  linkedAt: row.linkedAt.toISOString(),
});

/** A member's linked accounts. Null when the member is not in the caller's company. */
export async function listLinks(
  deps: Pick<LinkDeps, 'database'>,
  companyId: string,
  memberId: string,
): Promise<LinkedAccount[] | null> {
  return withCompany(deps.database, companyId, async (tx) => {
    const [member] = await tx
      .select({ id: members.id })
      .from(members)
      .where(eq(members.id, memberId));
    if (!member) return null;
    const rows = await tx
      .select()
      .from(channelIdentities)
      .where(eq(channelIdentities.memberId, memberId))
      .orderBy(channelIdentities.linkedAt);
    return rows.map(toAccount);
  });
}

export async function unlink(
  deps: Pick<LinkDeps, 'database'>,
  actor: Actor,
  input: { readonly memberId: string; readonly linkId: string },
): Promise<LinkResult<null>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const removed = await tx
      .delete(channelIdentities)
      .where(
        and(eq(channelIdentities.id, input.linkId), eq(channelIdentities.memberId, input.memberId)),
      )
      .returning({ kind: channelIdentities.kind });
    if (removed.length === 0) return { ok: false, status: 404, code: 'NOT_FOUND' };
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel_identity.unlinked',
      targetType: 'member',
      targetId: input.memberId,
      fields: removed.map((row) => row.kind),
    });
    return { ok: true, value: null };
  });
}

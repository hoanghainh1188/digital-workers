import { and, eq, type SQL } from 'drizzle-orm';
import { channelIdentities } from './schema/channels.ts';

/** Chat apps a member links an account on (change add-channel-zalo-dm). */
export type ChatAppKind = 'telegram' | 'zalo';

/**
 * Which linked identities of `kind` count. Zalo gives each bot its own user ids, so a Zalo
 * link belongs to one bot (design D9) and a Zalo lookup needs the bot; Telegram ignores it.
 */
export function identityScope(kind: ChatAppKind, botExternalId: string | undefined): SQL {
  if (kind === 'telegram') return eq(channelIdentities.kind, 'telegram');
  if (!botExternalId) throw new Error('a Zalo identity lookup needs the bot');
  return and(
    eq(channelIdentities.kind, 'zalo'),
    eq(channelIdentities.botExternalId, botExternalId),
  ) as SQL;
}

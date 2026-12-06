import { randomBytes } from 'node:crypto';
import { createZaloClient, type ZaloClient } from '@dw/channels';
import { type CompanyTx, chatGroups, type Database, withCompany } from '@dw/db';
import { and, eq, inArray, sql } from '@dw/db/drizzle';
import { Api, GrammyError } from 'grammy';
import type { BotResult } from './bots.ts';

/**
 * The chat-app calls behind connecting, checking and removing a bot, one provider per kind
 * (change add-channel-zalo-dm D6). `bots.ts` runs the shared flow; nothing here touches the
 * database except Telegram's group clean-up on disconnect.
 */

export const TELEGRAM_TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/;
/** Zalo Bot Platform token (D6). */
export const ZALO_TOKEN = /^\d{1,20}:[A-Za-z0-9_-]{8,256}$/;
const CHECK_TIMEOUT_SECONDS = 10;
const ALLOWED_UPDATES = ['message', 'my_chat_member'] as const;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export interface BotInfo {
  readonly externalId: string;
  readonly name: string;
  readonly username: string;
  readonly canReadAllGroupMessages: boolean;
}

export interface DisconnectContext {
  readonly database: Pick<Database, 'db'>;
  readonly actor: { readonly companyId: string };
  readonly channelId: string;
}

export interface BotProvider {
  readonly kind: 'telegram' | 'zalo';
  readonly unavailable: 'TELEGRAM_UNAVAILABLE' | 'ZALO_UNAVAILABLE';
  /** Zalo stores an http:// URL and overwrites the working one (zalo-probe E). */
  readonly requireHttps: boolean;
  readonly newSecret: () => string;
  readonly getMe: (token: string) => Promise<BotResult<BotInfo>>;
  /** Null when the app refused or could not be reached. */
  readonly setWebhook: (
    token: string,
    url: string,
    secret: string,
  ) => Promise<{ readonly verified: boolean } | null>;
  /** The URL the app has now ('' for none), or null when it could not be asked. */
  readonly webhookUrl: (token: string) => Promise<string | null>;
  /** Best effort: an app error does not stop a disconnect. */
  readonly deleteWebhook: (token: string) => Promise<void>;
  readonly beforeDisconnect?: (token: string, context: DisconnectContext) => Promise<void>;
  readonly afterDisconnect?: (tx: CompanyTx, channelId: string) => Promise<void>;
}

const unavailable = <K extends BotProvider['unavailable']>(code: K) =>
  ({ ok: false, status: 502, code }) as const;

export function telegramBotProvider(apiRoot: string): BotProvider {
  const api = (token: string) => new Api(token, { apiRoot, timeoutSeconds: CHECK_TIMEOUT_SECONDS });
  return {
    kind: 'telegram',
    unavailable: 'TELEGRAM_UNAVAILABLE',
    requireHttps: false,
    newSecret: () => randomBytes(32).toString('base64url'),
    getMe: async (token) => {
      try {
        const me = await api(token).getMe();
        // Every bot has a username; without one it cannot be mentioned (D6).
        if (!me.is_bot || !me.username) return { ok: false, status: 400, code: 'NOT_A_BOT' };
        return {
          ok: true,
          value: {
            externalId: String(me.id),
            name: me.first_name,
            username: me.username,
            canReadAllGroupMessages: me.can_read_all_group_messages,
          },
        };
      } catch (error) {
        if (
          error instanceof GrammyError &&
          (error.error_code === 401 || error.error_code === 404)
        ) {
          return { ok: false, status: 400, code: 'TOKEN_INVALID' };
        }
        return unavailable('TELEGRAM_UNAVAILABLE');
      }
    },
    setWebhook: async (token, url, secret) => {
      try {
        await api(token).setWebhook(url, {
          secret_token: secret,
          allowed_updates: [...ALLOWED_UPDATES],
          drop_pending_updates: true,
          max_connections: 10,
        });
        return { verified: true };
      } catch {
        return null;
      }
    },
    webhookUrl: async (token) => {
      const info = await api(token)
        .getWebhookInfo()
        .catch(() => null);
      return info ? (info.url ?? '') : null;
    },
    deleteWebhook: async (token) => {
      await api(token)
        .deleteWebhook({ drop_pending_updates: true })
        .catch(() => undefined);
    },
    // Leave the groups now: once the token is erased the bot could never leave, and a later
    // owner of the same bot would be told about these groups (security review).
    beforeDisconnect: async (token, context) => {
      const groups = await withCompany(context.database, context.actor.companyId, (tx) =>
        tx
          .select({ chatId: chatGroups.externalChatId })
          .from(chatGroups)
          .where(
            and(
              eq(chatGroups.workerChannelId, context.channelId),
              inArray(chatGroups.status, ['pending', 'registered']),
            ),
          ),
      );
      for (const group of groups) {
        await api(token)
          .leaveChat(group.chatId)
          .catch(() => undefined);
      }
    },
    afterDisconnect: async (tx, channelId) => {
      await tx
        .update(chatGroups)
        .set({ status: 'left', leftReason: 'disconnected', updatedAt: sql`now()` })
        .where(
          and(
            eq(chatGroups.workerChannelId, channelId),
            inArray(chatGroups.status, ['pending', 'registered']),
          ),
        );
    },
  };
}

/** 48 characters of [A-Za-z0-9] (Zalo allows 8–256 of [A-Za-z0-9_-], D2). */
function zaloSecret(): string {
  const bytes = randomBytes(48);
  let out = '';
  // 248 = 4 × 62: drop bytes above it so every character is equally likely.
  for (const byte of bytes) if (byte < 248) out += ALNUM[byte % 62];
  return out.length >= 48 ? out.slice(0, 48) : out + zaloSecret().slice(0, 48 - out.length);
}

export function zaloBotProvider(
  options: { readonly apiBase?: string; readonly client?: ZaloClient } = {},
): BotProvider {
  const client =
    options.client ??
    createZaloClient({ apiBase: options.apiBase, timeoutMs: CHECK_TIMEOUT_SECONDS * 1000 });
  return {
    kind: 'zalo',
    unavailable: 'ZALO_UNAVAILABLE',
    requireHttps: true,
    newSecret: zaloSecret,
    getMe: async (token) => {
      const me = await client.getMe(token);
      if (!me.ok) {
        return me.kind === 'invalid_token' || me.kind === 'rejected'
          ? { ok: false, status: 400, code: 'TOKEN_INVALID' }
          : unavailable('ZALO_UNAVAILABLE');
      }
      // The name people see is display_name; account_name looks like bot.XXXXXXXX (zalo-probe G).
      return {
        ok: true,
        value: {
          externalId: me.result.id,
          name: me.result.displayName || me.result.accountName,
          username: me.result.accountName,
          canReadAllGroupMessages: false,
        },
      };
    },
    setWebhook: async (token, url, secret) => {
      const set = await client.setWebhook(token, { url, secretToken: secret });
      return set.ok ? { verified: set.result.verified } : null;
    },
    webhookUrl: async (token) => {
      const info = await client.getWebhookInfo(token);
      return info.ok ? info.result.url : null;
    },
    deleteWebhook: async (token) => {
      await client.deleteWebhook(token);
    },
  };
}

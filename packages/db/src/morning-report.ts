import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PayrollScope } from './payroll.ts';
import { channelIdentities, workerChannels } from './schema/channels.ts';
import { type MorningReportDays, morningReportSettings } from './schema/payroll.ts';
import { departments, memberProfiles } from './schema/tenancy.ts';
import { workers } from './schema/workers.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * Morning report settings and recipients (change add-payroll-and-morning-report D5, D7, spec
 * morning-report). No settings row means the role's default: the Owner gets it at 08:00 on
 * weekdays by email, everyone else has it off.
 */

/** 06:00 – 10:00 Vietnam time, every 30 minutes (spec "Giờ và ngày gửi"). */
export const MORNING_REPORT_FIRST_MINUTE = 6 * 60;
export const MORNING_REPORT_LAST_MINUTE = 10 * 60;
export const MORNING_REPORT_STEP_MINUTES = 30;
export const MORNING_REPORT_DEFAULT_MINUTE = 8 * 60;

export const isReportMinute = (minute: number): boolean =>
  Number.isInteger(minute) &&
  minute >= MORNING_REPORT_FIRST_MINUTE &&
  minute <= MORNING_REPORT_LAST_MINUTE &&
  minute % MORNING_REPORT_STEP_MINUTES === 0;

export interface MorningReportSettings {
  readonly enabled: boolean;
  readonly sendMinute: number;
  readonly days: MorningReportDays;
  /** The Telegram bot the report goes through; null = email. */
  readonly telegramWorkerChannelId: string | null;
}

type RecipientRole = 'owner' | 'admin' | 'manager';
const RECIPIENT_ROLES: readonly RecipientRole[] = ['owner', 'admin', 'manager'];

export const isRecipientRole = (role: string): role is RecipientRole =>
  (RECIPIENT_ROLES as readonly string[]).includes(role);

export function defaultMorningReport(role: string): MorningReportSettings {
  return {
    enabled: role === 'owner',
    sendMinute: MORNING_REPORT_DEFAULT_MINUTE,
    days: 'weekdays',
    telegramWorkerChannelId: null,
  };
}

/** What a recipient's report covers: the company, or a Manager's own department (D10). */
export function reportScope(member: {
  readonly role: string;
  readonly departmentId: string | null;
}): PayrollScope | null {
  if (member.role === 'owner' || member.role === 'admin') return { kind: 'company' };
  if (member.role === 'manager' && member.departmentId) {
    return { kind: 'department', departmentId: member.departmentId };
  }
  return null;
}

export async function readMorningReportSettings(
  tx: CompanyTx,
  member: { readonly id: string; readonly role: string },
): Promise<MorningReportSettings> {
  const [row] = await tx
    .select({
      enabled: morningReportSettings.enabled,
      sendMinute: morningReportSettings.sendMinute,
      days: morningReportSettings.days,
      telegramWorkerChannelId: morningReportSettings.telegramWorkerChannelId,
    })
    .from(morningReportSettings)
    .where(eq(morningReportSettings.memberId, member.id));
  return row ?? defaultMorningReport(member.role);
}

export interface ReportBot {
  readonly workerChannelId: string;
  readonly workerId: string;
  readonly workerName: string;
  readonly botUsername: string;
}

/**
 * Telegram bots a recipient may pick (D7): active bots of Chính thức workers in the scope.
 * Checked when settings are saved and again before each send.
 */
export async function reportBots(tx: CompanyTx, scope: PayrollScope): Promise<ReportBot[]> {
  return tx
    .select({
      workerChannelId: workerChannels.id,
      workerId: workers.id,
      workerName: workers.name,
      botUsername: workerChannels.botUsername,
    })
    .from(workerChannels)
    .innerJoin(
      workers,
      and(eq(workers.companyId, workerChannels.companyId), eq(workers.id, workerChannels.workerId)),
    )
    .where(
      and(
        eq(workerChannels.kind, 'telegram'),
        eq(workerChannels.status, 'active'),
        eq(workers.status, 'active'),
        scope.kind === 'department' ? eq(workers.departmentId, scope.departmentId) : undefined,
      ),
    )
    .orderBy(asc(workers.name), asc(workerChannels.id));
}

export type SaveMorningReportResult =
  | { readonly kind: 'ok'; readonly settings: MorningReportSettings }
  | { readonly kind: 'bot_not_allowed' };

/**
 * Saves the member's own settings (D5). A chosen bot must be one of `reportBots` for the
 * member's scope. One `morning_report.updated` AuditEvent names the changed fields.
 */
export async function saveMorningReportSettings(
  tx: CompanyTx,
  member: { readonly id: string; readonly role: string; readonly departmentId: string | null },
  input: MorningReportSettings,
): Promise<SaveMorningReportResult> {
  const scope = reportScope(member);
  if (!scope) return { kind: 'bot_not_allowed' };
  if (input.telegramWorkerChannelId) {
    const bots = await reportBots(tx, scope);
    if (!bots.some((bot) => bot.workerChannelId === input.telegramWorkerChannelId)) {
      return { kind: 'bot_not_allowed' };
    }
  }
  const before = await readMorningReportSettings(tx, member);
  await tx
    .insert(morningReportSettings)
    .values({ companyId: sql`app.current_company_id()`, memberId: member.id, ...input })
    .onConflictDoUpdate({
      target: morningReportSettings.memberId,
      set: { ...input, updatedAt: sql`now()` },
    });
  const fields = (
    [
      ['enabled', before.enabled !== input.enabled],
      ['send_minute', before.sendMinute !== input.sendMinute],
      ['days', before.days !== input.days],
      ['channel', before.telegramWorkerChannelId !== input.telegramWorkerChannelId],
    ] as const
  ).flatMap(([name, changed]) => (changed ? [name] : []));
  await recordAudit(tx, {
    actorMemberId: member.id,
    action: 'morning_report.updated',
    targetType: 'member',
    targetId: member.id,
    fields,
  });
  return { kind: 'ok', settings: input };
}

export interface MorningReportRecipient {
  readonly memberId: string;
  readonly name: string;
  readonly role: RecipientRole;
  readonly departmentId: string | null;
  readonly departmentName: string | null;
  readonly settings: MorningReportSettings;
  /** The bot's username when the report goes through Telegram, else null (email). */
  readonly botUsername: string | null;
  readonly telegramLinked: boolean;
}

/** Owner / Admin / Manager members of the company with their settings (spec "Ai nhận"). */
export async function morningReportRecipients(tx: CompanyTx): Promise<MorningReportRecipient[]> {
  const rows = await tx
    .select({
      memberId: memberProfiles.id,
      name: memberProfiles.name,
      role: memberProfiles.role,
      departmentId: memberProfiles.departmentId,
      departmentName: departments.name,
      enabled: morningReportSettings.enabled,
      sendMinute: morningReportSettings.sendMinute,
      days: morningReportSettings.days,
      telegramWorkerChannelId: morningReportSettings.telegramWorkerChannelId,
      botUsername: workerChannels.botUsername,
      linked: sql<boolean>`exists (
        select 1 from ${channelIdentities}
         where ${channelIdentities.memberId} = ${memberProfiles.id}
           and ${channelIdentities.kind} = 'telegram')`,
    })
    .from(memberProfiles)
    .leftJoin(departments, eq(departments.id, memberProfiles.departmentId))
    .leftJoin(morningReportSettings, eq(morningReportSettings.memberId, memberProfiles.id))
    .leftJoin(workerChannels, eq(workerChannels.id, morningReportSettings.telegramWorkerChannelId))
    .where(
      and(eq(memberProfiles.status, 'active'), inArray(memberProfiles.role, [...RECIPIENT_ROLES])),
    )
    .orderBy(asc(memberProfiles.name), asc(memberProfiles.id));
  return rows.map((row) => {
    const role = row.role as RecipientRole;
    const settings: MorningReportSettings =
      row.enabled === null || row.sendMinute === null || row.days === null
        ? defaultMorningReport(role)
        : {
            enabled: row.enabled,
            sendMinute: row.sendMinute,
            days: row.days,
            telegramWorkerChannelId: row.telegramWorkerChannelId,
          };
    return {
      memberId: row.memberId,
      name: row.name,
      role,
      departmentId: row.departmentId,
      departmentName: row.departmentName,
      settings,
      botUsername: settings.telegramWorkerChannelId ? row.botUsername : null,
      telegramLinked: row.linked,
    };
  });
}

/** A member as the report job sees it: still active and still a recipient role (D5). */
export interface ReportMember {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: RecipientRole;
  readonly departmentId: string | null;
  readonly settings: MorningReportSettings;
}

/** Active Owner / Admin / Manager members whose report is on (default or saved). */
export async function enabledReportMembers(tx: CompanyTx): Promise<ReportMember[]> {
  const rows = await tx
    .select({
      id: memberProfiles.id,
      name: memberProfiles.name,
      email: memberProfiles.email,
      role: memberProfiles.role,
      departmentId: memberProfiles.departmentId,
      enabled: morningReportSettings.enabled,
      sendMinute: morningReportSettings.sendMinute,
      days: morningReportSettings.days,
      telegramWorkerChannelId: morningReportSettings.telegramWorkerChannelId,
    })
    .from(memberProfiles)
    .leftJoin(morningReportSettings, eq(morningReportSettings.memberId, memberProfiles.id))
    .where(
      and(eq(memberProfiles.status, 'active'), inArray(memberProfiles.role, [...RECIPIENT_ROLES])),
    );
  return rows.flatMap((row) => {
    const role = row.role as RecipientRole;
    const settings: MorningReportSettings =
      row.enabled === null || row.sendMinute === null || row.days === null
        ? defaultMorningReport(role)
        : {
            enabled: row.enabled,
            sendMinute: row.sendMinute,
            days: row.days,
            telegramWorkerChannelId: row.telegramWorkerChannelId,
          };
    if (!settings.enabled || !reportScope({ role, departmentId: row.departmentId })) return [];
    return [
      {
        id: row.id,
        name: row.name,
        email: row.email,
        role,
        departmentId: row.departmentId,
        settings,
      },
    ];
  });
}

/** One member by id, as `enabledReportMembers` sees them (for the test send, D9). */
export async function reportMember(tx: CompanyTx, memberId: string): Promise<ReportMember | null> {
  const [row] = await tx
    .select({
      id: memberProfiles.id,
      name: memberProfiles.name,
      email: memberProfiles.email,
      role: memberProfiles.role,
      departmentId: memberProfiles.departmentId,
      status: memberProfiles.status,
    })
    .from(memberProfiles)
    .where(eq(memberProfiles.id, memberId));
  if (row?.status !== 'active' || !isRecipientRole(row.role)) return null;
  if (!reportScope(row)) return null;
  const settings = await readMorningReportSettings(tx, { id: row.id, role: row.role });
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    departmentId: row.departmentId,
    settings,
  };
}

/** The member's linked Telegram user id, or null (D7: then the report goes by email). */
export async function telegramUserOf(tx: CompanyTx, memberId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: channelIdentities.externalUserId })
    .from(channelIdentities)
    .where(
      and(
        eq(channelIdentities.memberId, memberId),
        eq(channelIdentities.kind, 'telegram'),
        isNull(channelIdentities.botExternalId),
      ),
    );
  return row?.id ?? null;
}

import { eq, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { platformSettings } from './schema/billing.ts';

/**
 * The single platform settings row (change add-skill-builder-vi D8). Read on every
 * skill-builder turn, never cached, so a change applies to the next turn of every session.
 */

export type SkillBuilderModel = {
  readonly provider: 'anthropic' | 'openai';
  readonly id: string;
};

type Db = Database['db'];
type Reader = Db | Parameters<Parameters<Db['transaction']>[0]>[0];

/** The assistant model chosen by a platform admin, or null (= `WORKER_MODEL`). */
export async function readSkillBuilderModel(reader: Reader): Promise<SkillBuilderModel | null> {
  const [row] = await reader
    .select({
      provider: platformSettings.skillBuilderProvider,
      model: platformSettings.skillBuilderModel,
    })
    .from(platformSettings)
    .where(eq(platformSettings.id, 1));
  if (!row?.provider || !row.model) return null;
  return { provider: row.provider as SkillBuilderModel['provider'], id: row.model };
}

/** Sets (or clears with null) the assistant model. The caller checks the price and audits. */
export async function writeSkillBuilderModel(
  writer: Reader,
  model: SkillBuilderModel | null,
  userId: string,
): Promise<void> {
  await writer
    .update(platformSettings)
    .set({
      skillBuilderProvider: model?.provider ?? null,
      skillBuilderModel: model?.id ?? null,
      updatedBy: userId,
      updatedAt: sql`now()`,
    })
    .where(eq(platformSettings.id, 1));
}

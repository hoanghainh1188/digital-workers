import { describeError } from '@dw/core';
import {
  cleanupSkillBuilderUsage,
  type Database,
  expiredSkillBuilderSessions,
  expireSession,
  SKILL_BUILDER_IDLE_MS,
  withCompany,
} from '@dw/db';
import type { SkillBuilderLogger } from './common.ts';

/**
 * Job `skill-builder.sweep`, every 10 minutes (change add-skill-builder-vi D4): sessions idle
 * for 2 hours end with reason `expired`, each in its own company's context; usage rows older
 * than 400 days go. A failing session is logged and the others still run.
 */
export function createSweepJob(deps: {
  readonly database: Database;
  readonly logger: SkillBuilderLogger;
  readonly now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  return async function sweep(): Promise<{ expired: number; usageDeleted: number }> {
    const cutoff = new Date(now().getTime() - SKILL_BUILDER_IDLE_MS);
    let expired = 0;
    for (const { companyId, sessionId } of await expiredSkillBuilderSessions(
      deps.database,
      cutoff,
    )) {
      try {
        // Re-checked under a lock: a session touched since the listing is kept.
        if (
          await withCompany(deps.database, companyId, (tx) => expireSession(tx, sessionId, cutoff))
        ) {
          expired += 1;
        }
      } catch (error) {
        deps.logger.error(
          { companyId, sessionId, error: describeError(error) },
          'skill builder session sweep failed',
        );
      }
    }
    const usageDeleted = await cleanupSkillBuilderUsage(deps.database, now());
    if (expired > 0 || usageDeleted > 0) {
      deps.logger.info({ expired, usageDeleted }, 'skill builder sweep');
    }
    return { expired, usageDeleted };
  };
}

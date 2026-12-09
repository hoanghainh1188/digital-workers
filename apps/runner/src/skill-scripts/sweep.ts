import { describeError, SCRIPT_RUN_STALE_MS } from '@dw/core';
import {
  cleanupPendingSkillRuns,
  type Database,
  finishSkillRun,
  setCleanupPending,
  skillRunById,
  staleSkillRuns,
  withCompany,
} from '@dw/db';
import type { ProviderRefs, Sandbox } from '@dw/llm';
import { hasProviderRefs, type ScriptJobLogger } from './trial.ts';

/**
 * Job `skill-script.sweep` (change add-skill-scripts D9, D11). Every minute: runs still
 * `running` 5 minutes after their job took them have lost it → `failed` / `interrupted`, never
 * run again, and their provider copies are deleted. A run no job took within 5 minutes of its
 * creation is only ended: nothing reached the provider, and a late job can no longer take it.
 * Every 15 minutes: provider clean-ups that failed earlier are retried. A failing run is logged
 * and the others still go.
 */
export function createScriptSweepJob(deps: {
  readonly database: Database;
  readonly sandbox: Pick<Sandbox, 'cleanup'>;
  readonly logger: ScriptJobLogger;
  readonly now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  async function cleanUp(companyId: string, runId: string, refs: ProviderRefs) {
    if (!(await deps.sandbox.cleanup(refs))) return false;
    await withCompany(deps.database, companyId, (tx) => setCleanupPending(tx, runId, false));
    return true;
  }

  async function interrupt(companyId: string, runId: string): Promise<boolean> {
    const refs = await withCompany(deps.database, companyId, async (tx) => {
      const run = await skillRunById(tx, runId);
      if (!run) return null;
      const providerRefs = (run.providerRefs ?? {}) as ProviderRefs;
      const pending = hasProviderRefs(providerRefs);
      const ended = await finishSkillRun(tx, runId, {
        status: 'failed',
        errorCode: 'interrupted',
        chargeMicroVnd: run.chargeMicroVnd ?? 0n,
        cleanupPending: pending,
      });
      return ended && pending ? providerRefs : null;
    });
    if (refs) await cleanUp(companyId, runId, refs);
    return refs !== null;
  }

  return {
    async stale(): Promise<number> {
      const cutoff = new Date(now().getTime() - SCRIPT_RUN_STALE_MS);
      let interrupted = 0;
      for (const { companyId, runId } of await staleSkillRuns(deps.database, cutoff)) {
        try {
          await interrupt(companyId, runId);
          interrupted += 1;
        } catch (error) {
          deps.logger.error(
            { companyId, runId, error: describeError(error) },
            'stale script run sweep failed',
          );
        }
      }
      if (interrupted > 0) deps.logger.info({ interrupted }, 'stale script runs ended');
      return interrupted;
    },

    async cleanup(): Promise<number> {
      let cleaned = 0;
      for (const { companyId, runId } of await cleanupPendingSkillRuns(deps.database)) {
        try {
          const refs = await withCompany(deps.database, companyId, async (tx) => {
            const run = await skillRunById(tx, runId);
            return (run?.providerRefs ?? {}) as ProviderRefs;
          });
          if (await cleanUp(companyId, runId, refs)) cleaned += 1;
        } catch (error) {
          deps.logger.error(
            { companyId, runId, error: describeError(error) },
            'script run provider cleanup failed',
          );
        }
      }
      return cleaned;
    },
  };
}

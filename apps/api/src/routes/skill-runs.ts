import { SCRIPT_FILE_TEXTS } from '@dw/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { companyOutcome, denied, sendFailure } from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { runFile } from '../skill-runs/files.ts';
import { companyContext } from '../tenancy/index.ts';
import { workerActor } from '../workers/people.ts';
import type { OrgRouteDeps } from './departments.ts';
import { sendAttachment } from './skills.ts';

/** Files of skill script runs (change add-skill-scripts D8). */

const fileParams = z.object({ id: z.string(), fileId: z.string() });

export function registerSkillRunRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;
  const isUuid = (id: string) => z.uuid().safeParse(id).success;

  routes.get(
    '/api/skill-runs/:id/files/:fileId',
    { preHandler: guards.requireCompany, schema: { params: fileParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id, fileId } = request.params;
      if (!isUuid(id) || !isUuid(fileId)) {
        return guards.notFound(request, reply, 'skill_run', id);
      }
      const outcome = await companyOutcome(database, member.companyId, async (tx) => {
        const actor = await workerActor(tx, member);
        return actor ? runFile(tx, actor, id, fileId) : denied('FORBIDDEN');
      });
      // A file the caller may not see is not found (spec): no 403, no hint it exists.
      if (!outcome.ok) {
        if (outcome.kind === 'denied') return guards.notFound(request, reply, 'skill_run', id);
        return sendFailure(request, reply, deps, outcome, { type: 'skill_run', id });
      }
      if (outcome.value.kind === 'expired') {
        return reply
          .status(404)
          .send({ error: { code: 'file_expired', message: SCRIPT_FILE_TEXTS.expired } });
      }
      const file = outcome.value;
      return sendAttachment(reply, file.filename, file.mediaType, file.bytes);
    },
  );
}

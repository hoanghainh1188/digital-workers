import {
  dispatchBalanceEvents,
  type EffectivePrice,
  effectivePrice,
  effectiveSandboxPrice,
  type Notifier,
  type Provider,
  readBalance,
  recordSandboxUsage,
  recordUsage,
  silentNotifier,
  type TokenUsage,
} from '@dw/billing';
import {
  inputsWithinLimits,
  outputsWithinLimits,
  SCRIPT_LOG_TAIL_BYTES,
  type ScriptErrorCode,
} from '@dw/core/skills';
import type { Database } from '@dw/db';
import { maskSecrets } from '@dw/scanner';
import type { GatewayLogger } from './gateway.ts';
import type { ProviderKeyStore } from './keys.ts';
import {
  type AnthropicClient,
  AnthropicHttpError,
  anthropicClient,
  CODE_EXECUTION_TOOL,
  type ContentBlock,
  type Fetch,
  type MessageUsage,
  readExecution,
  type UploadFile,
} from './sandbox/anthropic-api.ts';
import { sandboxSystemPrompt, sandboxUserText } from './sandbox/prompt.vi.ts';
import { uploadCopy, uploadName } from './sandbox/upload-copy.ts';

/**
 * The single door to the provider's sandbox (change add-skill-scripts D1, D2, spec
 * skill-scripts). Order: precheck → upload skill → upload inputs → Messages (code execution,
 * up to 4 `pause_turn` continuations, each finished turn charged at once) → outputs → sandbox
 * time → delete everything at the provider. Nothing is sent before every precheck passes.
 */

export const MAX_CONTINUATIONS = 4;
const MAX_OUTPUT_TOKENS = 2048;

export type SandboxFile = {
  readonly filename: string;
  readonly mediaType: string;
  readonly content: Buffer;
};

export type ProviderRefs = {
  readonly skillId?: string;
  readonly inputFileIds?: readonly string[];
  readonly outputFileIds?: readonly string[];
};

export type SandboxRunRequest = {
  readonly companyId: string;
  readonly workerId?: string | null;
  readonly taskId?: string | null;
  /** The SkillRun row: names the upload (`dw-<runId>`). */
  readonly runId: string;
  readonly model: { readonly provider: Provider; readonly id: string };
  /** Every file of the version, as approved. */
  readonly skillFiles: readonly UploadFile[];
  /** Version description; only the upload copy's frontmatter is rewritten. */
  readonly skillDescription: string;
  /** `scripts/x.py` */
  readonly script: string;
  /** Files of the package passed as arguments (probation: the only inputs). */
  readonly packageInputs: readonly string[];
  /** Files uploaded into the container. */
  readonly inputs: readonly SandboxFile[];
  /** Free-form request (official workers, reviewers); a fixed sentence for probation. */
  readonly request: string | null;
  readonly deadline: Date;
  /** Stop button / Task cancellation. */
  readonly abortSignal?: AbortSignal;
  /** Persist provider ids before each step, so a crash still lets cleanup find them. */
  readonly onProviderRefs?: (refs: ProviderRefs) => Promise<void>;
};

export type SandboxStatus = 'succeeded' | 'timed_out' | 'stopped' | 'output_too_large' | 'failed';

export type SandboxRunResult = {
  readonly status: SandboxStatus;
  readonly errorCode: ScriptErrorCode | null;
  readonly outputs: readonly SandboxFile[];
  readonly logTail: string;
  /** Σ sale price of every CostEntry of the run (token turns + sandbox). */
  readonly chargeMicroVnd: bigint;
  /** Σ whole đồng debited. */
  readonly chargeVnd: number;
  readonly sandboxSeconds: number | null;
  readonly turns: number;
  readonly providerRefs: ProviderRefs;
  readonly cleanupPending: boolean;
};

/** Refused before anything reached the provider (spec "Kiểm trước"). */
export class SandboxRefusedError extends Error {
  readonly code: ScriptErrorCode;
  constructor(code: ScriptErrorCode) {
    super(`Script run refused: ${code}`);
    this.name = 'SandboxRefusedError';
    this.code = code;
  }
}

/** What the prechecks need: no file content, nothing sent anywhere. */
export type SandboxPrecheck = Pick<SandboxRunRequest, 'companyId' | 'model' | 'script'> & {
  readonly skillPaths: readonly string[];
  readonly inputSizes: readonly number[];
};

export type Sandbox = {
  /**
   * The checks `run` starts with (spec "Kiểm trước"), alone: throws `SandboxRefusedError`,
   * calls no provider. Lets a caller refuse before it records a run.
   */
  readonly precheck: (request: SandboxPrecheck) => Promise<void>;
  readonly run: (request: SandboxRunRequest) => Promise<SandboxRunResult>;
  /** Retry of a failed provider cleanup (D11). True when everything is gone. */
  readonly cleanup: (refs: ProviderRefs) => Promise<boolean>;
};

export type SandboxDeps = {
  readonly database: Pick<Database, 'db'>;
  readonly keys: Pick<ProviderKeyStore, 'get'>;
  readonly logger: GatewayLogger;
  readonly notifier?: Notifier;
  readonly now?: () => Date;
  readonly fetch?: Fetch;
};

type Charges = { micro: bigint; vnd: number };

export function createSandbox(deps: SandboxDeps): Sandbox {
  const now = deps.now ?? (() => new Date());
  const notifier = deps.notifier ?? silentNotifier;
  const fetcher: Fetch = deps.fetch ?? ((input, init) => fetch(input, init));

  async function clientFor(): Promise<AnthropicClient> {
    return anthropicClient(fetcher, await deps.keys.get('anthropic'));
  }

  async function cleanupWith(client: AnthropicClient, refs: ProviderRefs): Promise<boolean> {
    const ids = [...(refs.inputFileIds ?? []), ...(refs.outputFileIds ?? [])];
    const results = await Promise.allSettled([
      ...ids.map((id) => client.deleteFile(id)),
      ...(refs.skillId ? [client.deleteSkill(refs.skillId)] : []),
    ]);
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) deps.logger.warn({ failed }, 'sandbox cleanup incomplete');
    return failed === 0;
  }

  async function charge(
    request: SandboxRunRequest,
    price: EffectivePrice,
    usage: TokenUsage,
    at: Date,
    totals: Charges,
  ): Promise<void> {
    const record = await recordUsage(deps.database, {
      companyId: request.companyId,
      workerId: request.workerId ?? null,
      taskId: request.taskId ?? null,
      price,
      usage,
      at,
    });
    totals.micro += record.chargeMicroVnd;
    totals.vnd += record.debitVnd;
    dispatchBalanceEvents(notifier, request.companyId, record.events, () =>
      deps.logger.error({}, 'credit notification failed'),
    );
  }

  async function precheck(request: SandboxPrecheck) {
    if (request.model.provider !== 'anthropic')
      throw new SandboxRefusedError('sandbox_unavailable');
    const at = now();
    const sandboxPrice = await effectiveSandboxPrice(deps.database.db, 'anthropic', at);
    if (!sandboxPrice) throw new SandboxRefusedError('no_sandbox_price');
    const modelPrice = await effectivePrice(deps.database.db, 'anthropic', request.model.id, at);
    if (!modelPrice) throw new SandboxRefusedError('no_model_price');
    if ((await readBalance(deps.database, request.companyId)) <= 0) {
      throw new SandboxRefusedError('insufficient_credit');
    }
    if (!inputsWithinLimits(request.inputSizes)) {
      throw new SandboxRefusedError('input_too_large');
    }
    if (!request.skillPaths.includes(request.script)) {
      throw new SandboxRefusedError('script_not_found');
    }
    return { sandboxPrice, modelPrice };
  }

  return Object.freeze({
    async precheck(request: SandboxPrecheck): Promise<void> {
      await precheck(request);
    },

    async run(request: SandboxRunRequest): Promise<SandboxRunResult> {
      const { sandboxPrice, modelPrice } = await precheck({
        companyId: request.companyId,
        model: request.model,
        script: request.script,
        skillPaths: request.skillFiles.map((file) => file.path),
        inputSizes: request.inputs.map((file) => file.content.length),
      });
      const client = await clientFor();

      const controller = new AbortController();
      let reason: 'timeout' | 'stopped' | null = null;
      const abort = (why: 'timeout' | 'stopped') => {
        if (reason) return;
        reason = why;
        controller.abort();
      };
      const timer = setTimeout(
        () => abort('timeout'),
        Math.max(0, request.deadline.getTime() - now().getTime()),
      );
      const onStop = () => abort('stopped');
      if (request.abortSignal?.aborted) onStop();
      request.abortSignal?.addEventListener('abort', onStop, { once: true });

      const refs: { skillId?: string; inputFileIds: string[]; outputFileIds: string[] } = {
        inputFileIds: [],
        outputFileIds: [],
      };
      const saveRefs = async () => {
        try {
          await request.onProviderRefs?.({ ...refs });
        } catch {
          deps.logger.warn({ runId: request.runId }, 'provider refs not saved');
        }
      };
      const totals: Charges = { micro: 0n, vnd: 0 };
      const logs: string[] = [];
      const fileIds: string[] = [];
      const errorCodes: string[] = [];
      let containerStartedAt: Date | null = null;
      // Time of the call in flight: becomes the container's start only once the provider
      // answered, or the call was cut by the deadline / Stop (the container was live then).
      // A refused first call (4xx) never creates a container, so it is never billed.
      let callStartedAt: Date | null = null;
      let containerEndedAt: Date | null = null;
      let turns = 0;
      let outputs: SandboxFile[] = [];
      let status: SandboxStatus = 'succeeded';
      let errorCode: ScriptErrorCode | null = null;

      try {
        const folder = uploadName(request.runId);
        refs.skillId = await client.createSkill(
          folder,
          uploadCopy(request.skillFiles, folder, request.skillDescription),
          controller.signal,
        );
        await saveRefs();
        for (const file of request.inputs) {
          refs.inputFileIds.push(
            await client.uploadFile(file.filename, file.content, controller.signal),
          );
          await saveRefs();
        }

        const messages: { role: 'user' | 'assistant'; content: unknown }[] = [
          {
            role: 'user',
            content: [
              ...refs.inputFileIds.map((id) => ({ type: 'container_upload', file_id: id })),
              {
                type: 'text',
                text: sandboxUserText({
                  folder,
                  script: request.script,
                  uploads: request.inputs.map((file) => file.filename),
                  packageInputs: request.packageInputs,
                  request: request.request,
                }),
              },
            ],
          },
        ];
        let containerId: string | null = null;
        for (;;) {
          callStartedAt = now();
          const response = await client.message(
            {
              model: request.model.id,
              max_tokens: MAX_OUTPUT_TOKENS,
              system: sandboxSystemPrompt(folder),
              tools: [CODE_EXECUTION_TOOL],
              container: {
                ...(containerId ? { id: containerId } : {}),
                skills: [{ type: 'custom', skill_id: refs.skillId, version: 'latest' }],
              },
              messages,
            },
            controller.signal,
          );
          containerStartedAt ??= callStartedAt;
          containerEndedAt = now();
          turns += 1;
          await charge(request, modelPrice, tokenUsage(response.usage), containerEndedAt, totals);
          const execution = readExecution(response.content);
          fileIds.push(...execution.fileIds);
          logs.push(...execution.log);
          errorCodes.push(...execution.errorCodes);
          // The provider's own codes stay readable in the run's log (masked, last 4 KB).
          logs.push(...execution.errorCodes.map((code) => `[code_execution error: ${code}]`));
          containerId = response.container?.id ?? containerId;
          if (response.stop_reason !== 'pause_turn') break;
          if (turns > MAX_CONTINUATIONS) {
            status = 'failed';
            errorCode = 'provider_error';
            break;
          }
          messages.push({ role: 'assistant', content: response.content as ContentBlock[] });
        }

        refs.outputFileIds.push(...new Set(fileIds));
        await saveRefs();
        if (status === 'succeeded') {
          const metas = await Promise.all(
            refs.outputFileIds.map((id) => client.fileMeta(id, controller.signal)),
          );
          if (!outputsWithinLimits(metas.map((meta) => meta.size))) {
            status = 'output_too_large';
            errorCode = 'output_too_large';
          } else {
            outputs = await Promise.all(
              metas.map(async (meta) => ({
                filename: meta.filename,
                mediaType: meta.mimeType,
                content: await client.download(meta.id, controller.signal),
              })),
            );
            errorCode = toolErrorCode(errorCodes);
          }
        }
      } catch (error) {
        if (reason) {
          status = reason === 'timeout' ? 'timed_out' : 'stopped';
          errorCode = reason === 'timeout' ? 'script_timeout' : 'stopped';
          containerStartedAt ??= callStartedAt;
          if (containerStartedAt) containerEndedAt = now();
        } else {
          status = 'failed';
          errorCode = 'provider_error';
          deps.logger.warn(
            {
              runId: request.runId,
              status: error instanceof AnthropicHttpError ? error.status : null,
              error: error instanceof Error ? error.name : 'unknown',
            },
            'sandbox run failed',
          );
        }
        outputs = [];
      } finally {
        clearTimeout(timer);
        request.abortSignal?.removeEventListener('abort', onStop);
      }

      let sandboxSeconds: number | null = null;
      if (containerStartedAt) {
        const end = containerEndedAt ?? now();
        const record = await recordSandboxUsage(deps.database, {
          companyId: request.companyId,
          workerId: request.workerId ?? null,
          taskId: request.taskId ?? null,
          price: sandboxPrice,
          elapsedMs: end.getTime() - containerStartedAt.getTime(),
          at: end,
        });
        sandboxSeconds = record.seconds;
        totals.micro += record.chargeMicroVnd;
        totals.vnd += record.debitVnd;
        dispatchBalanceEvents(notifier, request.companyId, record.events, () =>
          deps.logger.error({}, 'credit notification failed'),
        );
      }

      const cleaned = await cleanupWith(client, refs);
      return {
        status,
        errorCode,
        outputs,
        logTail: logTail(logs),
        chargeMicroVnd: totals.micro,
        chargeVnd: totals.vnd,
        sandboxSeconds,
        turns,
        providerRefs: { ...refs },
        cleanupPending: !cleaned,
      };
    },

    async cleanup(refs: ProviderRefs): Promise<boolean> {
      return cleanupWith(await clientFor(), refs);
    },
  });
}

/** Anthropic usage → billable tokens (input_tokens already excludes cache reads / writes). */
/**
 * The run's `error_code` from the code execution tool's own errors (the script still ran to an
 * answer): `execution_time_exceeded` first, else the first provider code mapped onto ours.
 */
export function toolErrorCode(codes: readonly string[]): ScriptErrorCode | null {
  if (codes.length === 0) return null;
  if (codes.includes('execution_time_exceeded')) return 'execution_time_exceeded';
  return 'tool_error';
}

export function tokenUsage(usage: MessageUsage): TokenUsage {
  return {
    inputTokens: usage.input_tokens ?? 0,
    outputTokens: usage.output_tokens ?? 0,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}

/** Last 4 KB of the script output, secrets masked line by line, cut on a character boundary. */
export function logTail(parts: readonly string[]): string {
  const masked = parts.join('\n').split('\n').map(maskSecrets).join('\n');
  const bytes = Buffer.from(masked, 'utf8');
  if (bytes.length <= SCRIPT_LOG_TAIL_BYTES) return masked;
  let start = bytes.length - SCRIPT_LOG_TAIL_BYTES;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
  return bytes.subarray(start).toString('utf8');
}

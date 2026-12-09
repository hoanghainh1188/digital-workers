/**
 * Anthropic HTTP calls of a script run (change add-skill-scripts D1): Skills API, Files API and
 * Messages with the code execution tool. Plain `fetch` so the whole exchange is one contract
 * the tests pin down. Errors carry the HTTP status only, never a body or a header.
 */

export const ANTHROPIC_API = 'https://api.anthropic.com';
export const ANTHROPIC_VERSION = '2026-10-21';
export const CODE_EXECUTION_TOOL = { type: 'code_execution_20250825', name: 'code_execution' };

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export class AnthropicHttpError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`Anthropic ${what} failed with HTTP ${status}`);
    this.name = 'AnthropicHttpError';
    this.status = status;
  }
}

export type UploadFile = { readonly path: string; readonly content: Buffer };

export type MessageUsage = {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly cache_read_input_tokens?: number | null;
  readonly cache_creation_input_tokens?: number | null;
};

export type ContentBlock = { readonly type: string; readonly [key: string]: unknown };

export type MessageResponse = {
  readonly content: readonly ContentBlock[];
  readonly stop_reason: string | null;
  readonly usage: MessageUsage;
  readonly container?: { readonly id?: string } | null;
};

export type FileMeta = {
  readonly id: string;
  readonly filename: string;
  readonly size: number;
  readonly mimeType: string;
};

export type AnthropicClient = ReturnType<typeof anthropicClient>;

export function anthropicClient(fetcher: Fetch, apiKey: string) {
  const headers = (extra: Record<string, string> = {}) => ({
    'x-api-key': apiKey,
    'anthropic-version': ANTHROPIC_VERSION,
    ...extra,
  });

  async function call(what: string, path: string, init: RequestInit): Promise<Response> {
    const response = await fetcher(`${ANTHROPIC_API}${path}`, init);
    if (!response.ok) throw new AnthropicHttpError(what, response.status);
    return response;
  }

  return {
    /** POST /v1/skills, files under `<folder>/`. Returns the skill id. */
    async createSkill(
      folder: string,
      files: readonly UploadFile[],
      signal: AbortSignal,
    ): Promise<string> {
      const form = new FormData();
      form.append('display_title', folder);
      for (const file of files) {
        form.append('files[]', new Blob([new Uint8Array(file.content)]), `${folder}/${file.path}`);
      }
      const response = await call('skill upload', '/v1/skills', {
        method: 'POST',
        headers: headers(),
        body: form,
        signal,
      });
      const body = (await response.json()) as { id?: unknown };
      if (typeof body.id !== 'string') throw new AnthropicHttpError('skill upload', 502);
      return body.id;
    },

    async deleteSkill(id: string): Promise<void> {
      await call('skill delete', `/v1/skills/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: headers(),
      });
    },

    /** POST /v1/files (multipart field `file`). Returns the file id. */
    async uploadFile(filename: string, content: Buffer, signal: AbortSignal): Promise<string> {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(content)]), filename);
      const response = await call('file upload', '/v1/files', {
        method: 'POST',
        headers: headers(),
        body: form,
        signal,
      });
      const body = (await response.json()) as { id?: unknown };
      if (typeof body.id !== 'string') throw new AnthropicHttpError('file upload', 502);
      return body.id;
    },

    async fileMeta(id: string, signal: AbortSignal): Promise<FileMeta> {
      const response = await call('file metadata', `/v1/files/${encodeURIComponent(id)}`, {
        method: 'GET',
        headers: headers(),
        signal,
      });
      const body = (await response.json()) as {
        filename?: unknown;
        size_bytes?: unknown;
        mime_type?: unknown;
      };
      return {
        id,
        filename: typeof body.filename === 'string' ? body.filename : id,
        size: typeof body.size_bytes === 'number' ? body.size_bytes : 0,
        mimeType: typeof body.mime_type === 'string' ? body.mime_type : 'application/octet-stream',
      };
    },

    async download(id: string, signal: AbortSignal): Promise<Buffer> {
      const response = await call('file download', `/v1/files/${encodeURIComponent(id)}/content`, {
        method: 'GET',
        headers: headers(),
        signal,
      });
      return Buffer.from(await response.arrayBuffer());
    },

    async deleteFile(id: string): Promise<void> {
      await call('file delete', `/v1/files/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: headers(),
      });
    },

    async message(body: object, signal: AbortSignal): Promise<MessageResponse> {
      const response = await call('message', '/v1/messages', {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(body),
        signal,
      });
      return (await response.json()) as MessageResponse;
    },
  };
}

/** Output file ids and log text of one response's code execution results. */
export function readExecution(content: readonly ContentBlock[]): {
  fileIds: string[];
  log: string[];
  errorCodes: string[];
} {
  const fileIds: string[] = [];
  const log: string[] = [];
  const errorCodes: string[] = [];
  for (const block of content) {
    if (block.type !== 'bash_code_execution_tool_result') continue;
    const result = block.content as
      | {
          type?: string;
          stdout?: string;
          stderr?: string;
          error_code?: string;
          content?: ReadonlyArray<{ file_id?: unknown }>;
        }
      | undefined;
    if (!result) continue;
    if (result.type === 'bash_code_execution_tool_result_error') {
      if (result.error_code) errorCodes.push(result.error_code);
      continue;
    }
    if (result.stdout) log.push(result.stdout);
    if (result.stderr) log.push(result.stderr);
    for (const item of result.content ?? []) {
      if (typeof item.file_id === 'string') fileIds.push(item.file_id);
    }
  }
  return { fileIds, log, errorCodes };
}

import { ApiError } from './api.ts';

/** A downloaded output file of a script run (change add-skill-scripts D8). */
export interface RunFile {
  readonly filename: string;
  readonly blob: Blob;
}

export function runFilePath(runId: string, fileId: string): string {
  return `/api/skill-runs/${encodeURIComponent(runId)}/files/${encodeURIComponent(fileId)}`;
}

/** The name from `filename*=UTF-8''…`, else `filename="…"`, else `fallback`. */
export function dispositionFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // Malformed encoding: try the plain name.
    }
  }
  const plain = /filename="([^"]*)"/i.exec(header);
  return plain?.[1] || fallback;
}

/** Fetches the file with the session cookie. Throws ApiError (404 / file_expired / 401…). */
export async function fetchRunFile(runId: string, fileId: string): Promise<RunFile> {
  const response = await fetch(runFilePath(runId, fileId), { credentials: 'same-origin' });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(response.status, String(payload?.error?.code ?? 'UNKNOWN'));
  }
  return {
    filename: dispositionFilename(response.headers.get('content-disposition'), 'file'),
    blob: await response.blob(),
  };
}

/** Hands the file to the browser's download (an object URL, revoked right after). */
export function saveFile(file: RunFile): void {
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

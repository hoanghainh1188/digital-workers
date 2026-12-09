import { type CompanyTx, taskOutputFiles } from '@dw/db';

/**
 * Download links in a worker's answer (change add-skill-scripts D5): the model writes
 * `[[file:<id>]]`, code turns it into the absolute web link of that output file. Only
 * outputs of this Task's own runs count; any other id (made up, another Task's, another
 * company's) is dropped, so the model can never make up a link.
 */

const MARKER = /\[\[file:([^\]\s]{1,64})\]\]/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The web page `/files/<run>/<file>` (sign-in first if needed), not the API itself. */
export function fileLinkUrl(webOrigin: string, runId: string, fileId: string): string {
  return new URL(`/files/${runId}/${fileId}`, webOrigin).toString();
}

export async function resolveFileLinks(
  tx: CompanyTx,
  input: { readonly taskId: string; readonly webOrigin: string },
  text: string,
): Promise<string> {
  if (!text.includes('[[file:')) return text;
  const wanted = [...text.matchAll(MARKER)]
    .map((match) => match[1] ?? '')
    .filter((id) => UUID.test(id));
  const files = await taskOutputFiles(tx, input.taskId, [
    ...new Set(wanted.map((id) => id.toLowerCase())),
  ]);
  const links = new Map(
    files.map((file) => [file.id, fileLinkUrl(input.webOrigin, file.runId, file.id)]),
  );
  return text.replace(MARKER, (_, id: string) => links.get(id.toLowerCase()) ?? '');
}

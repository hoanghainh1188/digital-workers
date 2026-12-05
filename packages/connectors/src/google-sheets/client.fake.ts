import type { ConnectorErrorCode } from '@dw/core/connectors';
import { parseA1 } from './a1.ts';
import type { CellValue, SheetsClient, SheetsResult } from './client.ts';

/**
 * An in-memory Google Sheets for tests (design D3): files, sheets, cells, and every call
 * received. No test ever calls Google.
 */

export interface FakeFile {
  title: string;
  /** False: Google answers 403 as for a file not shared with the service account. */
  shared: boolean;
  sheets: Map<string, string[][]>;
}

export interface FakeCall {
  readonly method: keyof SheetsClient;
  readonly spreadsheetId?: string;
  readonly range?: string;
  readonly values?: readonly (readonly CellValue[])[];
  readonly title?: string;
}

const cellText = (cell: CellValue): string => (cell === null ? '' : String(cell));

export interface FakeSheets extends SheetsClient {
  readonly files: Map<string, FakeFile>;
  readonly calls: FakeCall[];
  /** Calls that would change a file. */
  writes(): readonly FakeCall[];
  /** The next call (any) answers this error. */
  failNext(code: ConnectorErrorCode): void;
  /** Every call answers auth_failed (the key was deleted on Google). */
  authFails: boolean;
}

export function createFakeSheets(
  initial: Record<
    string,
    { title: string; shared?: boolean; sheets: Record<string, string[][]> }
  > = {},
): FakeSheets {
  const files = new Map<string, FakeFile>();
  for (const [id, file] of Object.entries(initial)) {
    files.set(id, {
      title: file.title,
      shared: file.shared ?? true,
      sheets: new Map(
        Object.entries(file.sheets).map(([name, rows]) => [name, rows.map((r) => [...r])]),
      ),
    });
  }
  const calls: FakeCall[] = [];
  let nextError: ConnectorErrorCode | null = null;

  function gate<T>(call: FakeCall): { file: FakeFile } | SheetsResult<T> {
    calls.push(call);
    if (fake.authFails) return { ok: false, code: 'auth_failed' };
    if (nextError) {
      const code = nextError;
      nextError = null;
      return { ok: false, code };
    }
    const file = call.spreadsheetId === undefined ? undefined : files.get(call.spreadsheetId);
    if (!file) return { ok: false, code: 'not_found' };
    if (!file.shared) return { ok: false, code: 'not_shared' };
    return { file };
  }

  const fake: FakeSheets = {
    files,
    calls,
    authFails: false,
    writes: () =>
      calls.filter((c) => ['updateValues', 'appendValues', 'addSheet'].includes(c.method)),
    failNext(code) {
      nextError = code;
    },
    async checkAuth() {
      calls.push({ method: 'checkAuth' });
      return fake.authFails ? { ok: false, code: 'auth_failed' } : { ok: true, value: null };
    },
    async spreadsheet(spreadsheetId) {
      const gated = gate<never>({ method: 'spreadsheet', spreadsheetId });
      if (!('file' in gated)) return gated;
      return {
        ok: true,
        value: {
          title: gated.file.title,
          sheets: [...gated.file.sheets.keys()].map((title, sheetId) => ({ sheetId, title })),
        },
      };
    },
    async getValues(spreadsheetId, range) {
      const gated = gate<never>({ method: 'getValues', spreadsheetId, range });
      if (!('file' in gated)) return gated;
      const box = parseA1(range);
      const rows = box ? gated.file.sheets.get(box.sheet) : undefined;
      if (!box || !rows) return { ok: false, code: 'bad_range' };
      const endRow = box.endRow ?? rows.length - 1;
      const width = Math.max(0, ...rows.map((r) => r.length));
      const endCol = box.endCol ?? width - 1;
      const values: string[][] = [];
      for (let r = box.row; r <= Math.min(endRow, rows.length - 1); r += 1) {
        values.push((rows[r] ?? []).slice(box.col, endCol + 1));
      }
      while (values.length > 0 && (values.at(-1) ?? []).every((cell) => cell === '')) values.pop();
      return { ok: true, value: { range, values } };
    },
    async updateValues(spreadsheetId, range, values) {
      const gated = gate<never>({ method: 'updateValues', spreadsheetId, range, values });
      if (!('file' in gated)) return gated;
      const box = parseA1(range);
      const rows = box ? gated.file.sheets.get(box.sheet) : undefined;
      if (!box || !rows) return { ok: false, code: 'bad_range' };
      let cells = 0;
      values.forEach((line, r) => {
        const index = box.row + r;
        const target = rows[index] ?? [];
        rows[index] = target;
        line.forEach((cell, c) => {
          while (target.length < box.col + c) target.push('');
          target[box.col + c] = cellText(cell);
          cells += 1;
        });
      });
      return { ok: true, value: { updatedRange: range, updatedCells: cells } };
    },
    async appendValues(spreadsheetId, range, values) {
      const gated = gate<never>({ method: 'appendValues', spreadsheetId, range, values });
      if (!('file' in gated)) return gated;
      const box = parseA1(range);
      const rows = box ? gated.file.sheets.get(box.sheet) : undefined;
      if (!box || !rows) return { ok: false, code: 'bad_range' };
      const first = rows.length + 1;
      for (const line of values) rows.push(line.map(cellText));
      return {
        ok: true,
        value: { updatedRange: `${range}!A${first}:A${rows.length}`, updatedRows: values.length },
      };
    },
    async addSheet(spreadsheetId, title) {
      const gated = gate<never>({ method: 'addSheet', spreadsheetId, title });
      if (!('file' in gated)) return gated;
      if (gated.file.sheets.has(title)) return { ok: false, code: 'bad_range' };
      gated.file.sheets.set(title, []);
      return { ok: true, value: null };
    },
  };
  return fake;
}

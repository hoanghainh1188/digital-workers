import type { ConnectorErrorCode } from '@dw/core/connectors';
import { z } from 'zod';
import { accessToken, type ServiceAccountKey } from './auth.ts';

/**
 * A thin Google Sheets API v4 client over `fetch` (design D3, 0.2 #214): the five calls the
 * tools need. Errors map to fixed codes; the raw Google error body (it may hold cell values)
 * is never returned nor logged.
 */

export type CellValue = string | number | boolean | null;

export interface SheetInfo {
  readonly sheetId: number;
  readonly title: string;
}

export type SheetsResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

export interface SheetsClient {
  /** Gets an access token: checks the credentials. */
  checkAuth(signal: AbortSignal): Promise<SheetsResult<null>>;
  spreadsheet(
    id: string,
    signal: AbortSignal,
  ): Promise<SheetsResult<{ readonly title: string; readonly sheets: readonly SheetInfo[] }>>;
  /** Values as the user sees them (FORMATTED_VALUE): formulas are never exposed. */
  getValues(
    id: string,
    range: string,
    signal: AbortSignal,
  ): Promise<
    SheetsResult<{ readonly range: string; readonly values: readonly (readonly string[])[] }>
  >;
  /** Writes RAW: nothing is parsed as a formula, date or number. */
  updateValues(
    id: string,
    range: string,
    values: readonly (readonly CellValue[])[],
    signal: AbortSignal,
  ): Promise<SheetsResult<{ readonly updatedRange: string; readonly updatedCells: number }>>;
  /** Appends rows after the table, RAW, inserting rows. */
  appendValues(
    id: string,
    range: string,
    values: readonly (readonly CellValue[])[],
    signal: AbortSignal,
  ): Promise<SheetsResult<{ readonly updatedRange: string; readonly updatedRows: number }>>;
  addSheet(id: string, title: string, signal: AbortSignal): Promise<SheetsResult<null>>;
}

const API = 'https://sheets.googleapis.com/v4/spreadsheets';

/** Google status → fixed code (design D3). */
export function codeForStatus(status: number, body: string): ConnectorErrorCode {
  if (status === 401) return 'auth_failed';
  if (status === 403) return 'not_shared';
  if (status === 404) return 'not_found';
  if (status === 400) return body.includes('invalid_grant') ? 'auth_failed' : 'bad_range';
  return 'unavailable';
}

export { a1 } from './a1.ts';

export interface ClientOptions {
  readonly fetchFn?: typeof fetch;
  /** Notified of each failure with its code and HTTP status only. */
  readonly onError?: (info: {
    readonly code: ConnectorErrorCode;
    readonly status: number | null;
  }) => void;
}

export function createSheetsClient(
  key: ServiceAccountKey,
  options: ClientOptions = {},
): SheetsClient {
  const fetchFn = options.fetchFn ?? fetch;
  const fail = <T>(code: ConnectorErrorCode, status: number | null): SheetsResult<T> => {
    options.onError?.({ code, status });
    return { ok: false, code };
  };

  async function call<T>(
    path: string,
    init: { readonly method: 'GET' | 'POST' | 'PUT'; readonly body?: unknown },
    signal: AbortSignal,
    parse: z.ZodType<T>,
  ): Promise<SheetsResult<T>> {
    const token = await accessToken(key, { fetchFn, signal });
    if (!token.ok) return fail(token.code, null);
    let response: Response;
    try {
      response = await fetchFn(`${API}/${path}`, {
        method: init.method,
        headers: {
          authorization: `Bearer ${token.token}`,
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      return fail('unavailable', null);
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return fail(codeForStatus(response.status, text), response.status);
    }
    const body = parse.safeParse(await response.json().catch(() => null));
    return body.success ? { ok: true, value: body.data } : fail('unavailable', response.status);
  }

  const id = (value: string) => encodeURIComponent(value);
  const range = (value: string) => encodeURIComponent(value);
  const toCells = (values: readonly (readonly CellValue[])[]) =>
    values.map((row) => row.map((cell) => (cell === null ? '' : cell)));

  return {
    async checkAuth(signal) {
      const token = await accessToken(key, { fetchFn, signal });
      return token.ok ? { ok: true, value: null } : fail(token.code, null);
    },
    async spreadsheet(spreadsheetId, signal) {
      const result = await call(
        `${id(spreadsheetId)}?fields=${encodeURIComponent('properties.title,sheets.properties(sheetId,title)')}`,
        { method: 'GET' },
        signal,
        z.object({
          properties: z.object({ title: z.string() }),
          sheets: z
            .array(z.object({ properties: z.object({ sheetId: z.number(), title: z.string() }) }))
            .default([]),
        }),
      );
      if (!result.ok) return result;
      return {
        ok: true,
        value: {
          title: result.value.properties.title,
          sheets: result.value.sheets.map((sheet) => sheet.properties),
        },
      };
    },
    async getValues(spreadsheetId, a1Range, signal) {
      const result = await call(
        `${id(spreadsheetId)}/values/${range(a1Range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`,
        { method: 'GET' },
        signal,
        z.object({
          range: z.string(),
          values: z.array(z.array(z.unknown())).default([]),
        }),
      );
      if (!result.ok) return result;
      return {
        ok: true,
        value: {
          range: result.value.range,
          values: result.value.values.map((row) =>
            row.map((cell) => (cell == null ? '' : String(cell))),
          ),
        },
      };
    },
    async updateValues(spreadsheetId, a1Range, values, signal) {
      const result = await call(
        `${id(spreadsheetId)}/values/${range(a1Range)}?valueInputOption=RAW`,
        {
          method: 'PUT',
          body: { range: a1Range, majorDimension: 'ROWS', values: toCells(values) },
        },
        signal,
        z.object({ updatedRange: z.string(), updatedCells: z.number().default(0) }),
      );
      return result;
    },
    async appendValues(spreadsheetId, a1Range, values, signal) {
      const result = await call(
        `${id(spreadsheetId)}/values/${range(a1Range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
        {
          method: 'POST',
          body: { range: a1Range, majorDimension: 'ROWS', values: toCells(values) },
        },
        signal,
        z.object({
          updates: z.object({ updatedRange: z.string(), updatedRows: z.number().default(0) }),
        }),
      );
      if (!result.ok) return result;
      return { ok: true, value: result.value.updates };
    },
    async addSheet(spreadsheetId, title, signal) {
      const result = await call(
        `${id(spreadsheetId)}:batchUpdate`,
        { method: 'POST', body: { requests: [{ addSheet: { properties: { title } } }] } },
        signal,
        z.object({}).passthrough(),
      );
      return result.ok ? { ok: true, value: null } : result;
    },
  };
}

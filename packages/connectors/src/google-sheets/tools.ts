import { clip } from '@dw/core/approvals';
import {
  CONNECTOR_ERROR_TEXTS,
  CONNECTOR_TEXTS,
  type ConnectorErrorCode,
  draftSheetTitle,
} from '@dw/core/connectors';
import { wrapData } from '@dw/core/runtime';
import { z } from 'zod';
import type { ConnectorTool, ToolContext, ToolResult } from '../types.ts';
import { a1, columnLetters, parseA1 } from './a1.ts';
import type { CellValue, SheetsClient } from './client.ts';
import { SHEETS_TEXTS } from './texts.vi.ts';

/**
 * The Google Sheets tools (design D7, D10, 0.2 #210, #212). Read tools run at once; draft /
 * write tools are actions of the approval engine. Everything read from Google reaches the
 * model inside `<data source="sheets:<file uuid>">`.
 */

/** Read limits per call (0.2 #212). */
export const MAX_READ_CELLS = 2_000;
export const MAX_READ_BYTES = 32 * 1024;
/** Write limits per call (0.2 #212). */
export const MAX_WRITE_ROWS = 200;
export const MAX_WRITE_CELLS = 2_000;
export const MAX_CELL_CHARS = 5_000;

type Ctx = ToolContext<SheetsClient>;

const fileParam = z.uuid();
const sheetParam = z.string().trim().min(1).max(100);
/** A1 range without a sheet name: `A1`, `A1:D20`, `A:A`, `3:5`. */
const rangeParam = z
  .string()
  .trim()
  .max(30)
  .regex(/^[A-Za-z]{0,3}\d{0,7}(:[A-Za-z]{0,3}\d{0,7})?$/)
  .refine((value) => /[A-Za-z0-9]/.test(value));
const cell = z.union([z.string().max(MAX_CELL_CHARS), z.number().finite(), z.boolean(), z.null()]);
const rows = z
  .array(z.array(cell).min(1).max(MAX_WRITE_CELLS))
  .min(1)
  .max(MAX_WRITE_ROWS)
  .refine((value) => value.reduce((sum, row) => sum + row.length, 0) <= MAX_WRITE_CELLS);

const fileSchema = { type: 'string', description: 'Id file (lấy từ sheets_list_files)' } as const;
const sheetSchema = { type: 'string', description: 'Tên trang trong file' } as const;
const rangeSchema = {
  type: 'string',
  description: 'Dải ô kiểu A1, không có tên trang, vd. "A1:D20"',
} as const;
const rowsSchema = {
  type: 'array',
  description: `Các dòng, mỗi dòng là mảng giá trị ô (tối đa ${MAX_WRITE_ROWS} dòng, ${MAX_WRITE_CELLS} ô)`,
  items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
} as const;

const failure = (code: ConnectorErrorCode): ToolResult => ({
  ok: false,
  error: CONNECTOR_ERROR_TEXTS[code],
  code,
});

/** The checked file of a file tool (the runtime always sets it for these tools). */
function fileOf(ctx: Ctx) {
  if (!ctx.resource) throw new Error('file tool called without a checked file');
  return ctx.resource;
}

const source = (resourceId: string) => `sheets:${resourceId.toLowerCase()}`;
const tsvCell = (value: string) => value.replace(/[\t\r\n]+/g, ' ');

/**
 * Cuts rows to the read limits. `partial`: the last kept row was cut inside, so reading on
 * starts again at that row.
 */
function cutRows(values: readonly (readonly string[])[]): {
  kept: string[][];
  cut: boolean;
  partial: boolean;
} {
  const kept: string[][] = [];
  let cells = 0;
  let bytes = 0;
  for (const row of values) {
    const line: string[] = [];
    for (const value of row) {
      const text = tsvCell(value);
      const size = Buffer.byteLength(text, 'utf8') + 1;
      if (cells + 1 > MAX_READ_CELLS || bytes + size > MAX_READ_BYTES) {
        if (line.length > 0) kept.push(line);
        return { kept, cut: true, partial: line.length > 0 };
      }
      line.push(text);
      cells += 1;
      bytes += size;
    }
    kept.push(line);
  }
  return { kept, cut: false, partial: false };
}

/** The cell to read next after `shown` full rows from the start of `range`. */
function nextCell(range: string, shown: number): string {
  const box = parseA1(range);
  if (!box) return 'A1';
  return `${columnLetters(box.col)}${box.row + 1 + shown}`;
}

async function sheetMissing(ctx: Ctx, sheet: string): Promise<ToolResult> {
  const file = fileOf(ctx);
  const info = await ctx.client.spreadsheet(file.externalId, ctx.signal);
  if (!info.ok) return failure(info.code);
  if (info.value.sheets.some((entry) => entry.title === sheet)) return failure('bad_range');
  return {
    ok: false,
    code: 'bad_range',
    error: `${CONNECTOR_TEXTS.sheetMissing(sheet)}\n${wrapData(
      source(file.id),
      info.value.sheets.map((entry) => entry.title).join('\n'),
    )}`,
  };
}

const listFilesParams = z.strictObject({});
export const sheetsListFiles: ConnectorTool<z.infer<typeof listFilesParams>, SheetsClient> = {
  name: 'sheets_list_files',
  description:
    'Liệt kê các file Google Sheets bạn được cấp quyền: id, mức quyền (đọc / soạn nháp / ghi), tên file và các trang.',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  params: listFilesParams,
  level: 'read',
  visibility: 'private',
  async run(ctx) {
    if (ctx.files.length === 0) return { ok: true, text: CONNECTOR_TEXTS.noFiles };
    const blocks: string[] = [];
    for (const { resource, level } of ctx.files) {
      const info = await ctx.client.spreadsheet(resource.externalId, ctx.signal);
      const detail = info.ok
        ? `${resource.title}\n${SHEETS_TEXTS.sheetsLine(info.value.sheets.map((s) => s.title))}`
        : `${resource.title}\n${CONNECTOR_TEXTS.fileUnopenable}`;
      blocks.push(
        `${SHEETS_TEXTS.fileLine(resource.id, SHEETS_TEXTS.levels[level])}\n${wrapData(source(resource.id), detail)}`,
      );
    }
    return { ok: true, text: blocks.join('\n\n') };
  },
};

const readParams = z.strictObject({ file: fileParam, sheet: sheetParam, range: rangeParam });
export const sheetsReadRange: ConnectorTool<z.infer<typeof readParams>, SheetsClient> = {
  name: 'sheets_read_range',
  description: `Đọc một dải ô của một trang trong file Google Sheets. Tối đa ${MAX_READ_CELLS} ô mỗi lần; dải lớn hơn bị cắt và có ghi chú chỗ đọc tiếp.`,
  inputSchema: {
    type: 'object',
    properties: { file: fileSchema, sheet: sheetSchema, range: rangeSchema },
    required: ['file', 'sheet', 'range'],
    additionalProperties: false,
  },
  params: readParams,
  level: 'read',
  visibility: 'private',
  resourceParam: 'file',
  async run(ctx, params) {
    const file = fileOf(ctx);
    const result = await ctx.client.getValues(
      file.externalId,
      a1(params.sheet, params.range),
      ctx.signal,
    );
    if (!result.ok) {
      return result.code === 'bad_range' ? sheetMissing(ctx, params.sheet) : failure(result.code);
    }
    const { kept, cut, partial } = cutRows(result.value.values);
    const realRange = result.value.range.includes('!')
      ? result.value.range.slice(result.value.range.lastIndexOf('!') + 1)
      : params.range;
    const body = [
      SHEETS_TEXTS.readHeader(params.sheet, realRange),
      ...kept.map((row) => row.join('\t')),
    ].join('\n');
    const data = wrapData(source(file.id), body);
    if (!cut) return { ok: true, text: data };
    const next = nextCell(result.value.range, kept.length - (partial ? 1 : 0));
    // The note is outside the data block: it comes from code, not from the file.
    return { ok: true, text: `${data}\n${CONNECTOR_TEXTS.readCut(next)}` };
  },
};

/** Rows shown on an approval card: at most 10 (design D11). */
function previewRows(values: readonly (readonly CellValue[])[]): string {
  const shown = values
    .slice(0, 10)
    .map((row) => row.map((v) => (v === null ? '' : String(v))).join(' | '));
  const more = values.length > 10 ? [SHEETS_TEXTS.moreRows(values.length - 10)] : [];
  return [...shown, ...more].join('\n');
}

const titleOf = (params: { readonly resourceTitle?: string }) =>
  params.resourceTitle ?? SHEETS_TEXTS.unknownFile;

async function ensureDraftSheet(ctx: Ctx): Promise<{ ok: true; title: string } | ToolResult> {
  const file = fileOf(ctx);
  const title = draftSheetTitle(ctx.worker.name, ctx.worker.id);
  const info = await ctx.client.spreadsheet(file.externalId, ctx.signal);
  if (!info.ok) return failure(info.code);
  if (!info.value.sheets.some((sheet) => sheet.title === title)) {
    const added = await ctx.client.addSheet(file.externalId, title, ctx.signal);
    if (!added.ok) return failure(added.code);
  }
  return { ok: true, title };
}

const draftAppendParams = z.strictObject({ file: fileParam, rows });
export const sheetsDraftAppendRows: ConnectorTool<
  z.infer<typeof draftAppendParams>,
  SheetsClient
> = {
  name: 'sheets_draft_append_rows',
  description:
    'Soạn nháp: thêm dòng vào trang nháp riêng của bạn trong file (tạo trang nếu chưa có). Không ghi được trang khác.',
  inputSchema: {
    type: 'object',
    properties: { file: fileSchema, rows: rowsSchema },
    required: ['file', 'rows'],
    additionalProperties: false,
  },
  params: draftAppendParams,
  level: 'draft',
  visibility: 'private',
  resourceParam: 'file',
  action: {
    label: SHEETS_TEXTS.labels.draft,
    risk: 'normal',
    conditions: ['always'],
    mandatoryConditions: ['always'],
    facts: () => ({}),
    summarize: (params) =>
      clip(`${SHEETS_TEXTS.draftTarget(titleOf(params))}\n${previewRows(params.rows)}`),
    doneText: (params) => SHEETS_TEXTS.draftDone(params.rows.length, titleOf(params)),
  },
  async run(ctx, params) {
    const sheet = await ensureDraftSheet(ctx);
    if (!('title' in sheet)) return sheet;
    const result = await ctx.client.appendValues(
      fileOf(ctx).externalId,
      a1(sheet.title, 'A1'),
      params.rows,
      ctx.signal,
    );
    if (!result.ok) return failure(result.code);
    return { ok: true, text: SHEETS_TEXTS.appended(result.value.updatedRows, sheet.title) };
  },
};

const draftUpdateParams = z.strictObject({
  file: fileParam,
  range: rangeParam,
  values: rows,
});
export const sheetsDraftUpdateCells: ConnectorTool<
  z.infer<typeof draftUpdateParams>,
  SheetsClient
> = {
  name: 'sheets_draft_update_cells',
  description:
    'Soạn nháp: sửa một dải ô trong trang nháp riêng của bạn (dải không có tên trang). Không ghi được trang khác.',
  inputSchema: {
    type: 'object',
    properties: { file: fileSchema, range: rangeSchema, values: rowsSchema },
    required: ['file', 'range', 'values'],
    additionalProperties: false,
  },
  params: draftUpdateParams,
  level: 'draft',
  visibility: 'private',
  resourceParam: 'file',
  action: {
    label: SHEETS_TEXTS.labels.draft,
    risk: 'normal',
    conditions: ['always'],
    mandatoryConditions: ['always'],
    facts: () => ({}),
    summarize: (params) =>
      clip(
        `${SHEETS_TEXTS.draftTarget(titleOf(params))} · ${params.range}\n${previewRows(params.values)}`,
      ),
    doneText: (params) => SHEETS_TEXTS.draftDone(params.values.length, titleOf(params)),
  },
  async run(ctx, params) {
    const sheet = await ensureDraftSheet(ctx);
    if (!('title' in sheet)) return sheet;
    const result = await ctx.client.updateValues(
      fileOf(ctx).externalId,
      a1(sheet.title, params.range),
      params.values,
      ctx.signal,
    );
    if (!result.ok) return failure(result.code);
    return { ok: true, text: SHEETS_TEXTS.updated(result.value.updatedCells, sheet.title) };
  },
};

const appendParams = z.strictObject({ file: fileParam, sheet: sheetParam, rows });
export const sheetsAppendRows: ConnectorTool<z.infer<typeof appendParams>, SheetsClient> = {
  name: 'sheets_append_rows',
  description: 'Thêm dòng vào cuối một trang trong file. Mỗi lần ghi luôn cần người duyệt trước.',
  inputSchema: {
    type: 'object',
    properties: { file: fileSchema, sheet: sheetSchema, rows: rowsSchema },
    required: ['file', 'sheet', 'rows'],
    additionalProperties: false,
  },
  params: appendParams,
  level: 'write',
  visibility: 'private',
  resourceParam: 'file',
  action: {
    label: SHEETS_TEXTS.labels.append,
    risk: 'high',
    conditions: ['always'],
    mandatoryConditions: ['always'],
    facts: () => ({}),
    summarize: (params) =>
      clip(
        `${SHEETS_TEXTS.appendTarget(titleOf(params), params.sheet)}\n${previewRows(params.rows)}`,
      ),
    doneText: (params) => SHEETS_TEXTS.writeDone(params.rows.length, titleOf(params), params.sheet),
  },
  async run(ctx, params) {
    const result = await ctx.client.appendValues(
      fileOf(ctx).externalId,
      a1(params.sheet, 'A1'),
      params.rows,
      ctx.signal,
    );
    if (!result.ok) return failure(result.code);
    return { ok: true, text: SHEETS_TEXTS.appended(result.value.updatedRows, params.sheet) };
  },
};

const updateParams = z.strictObject({
  file: fileParam,
  sheet: sheetParam,
  range: rangeParam,
  values: rows,
});
export const sheetsUpdateCells: ConnectorTool<z.infer<typeof updateParams>, SheetsClient> = {
  name: 'sheets_update_cells',
  description: 'Sửa một dải ô của một trang trong file. Mỗi lần ghi luôn cần người duyệt trước.',
  inputSchema: {
    type: 'object',
    properties: { file: fileSchema, sheet: sheetSchema, range: rangeSchema, values: rowsSchema },
    required: ['file', 'sheet', 'range', 'values'],
    additionalProperties: false,
  },
  params: updateParams,
  level: 'write',
  visibility: 'private',
  resourceParam: 'file',
  action: {
    label: SHEETS_TEXTS.labels.update,
    risk: 'high',
    conditions: ['always'],
    mandatoryConditions: ['always'],
    facts: () => ({}),
    summarize: (params) =>
      clip(
        `${SHEETS_TEXTS.updateTarget(titleOf(params), params.sheet, params.range)}\n${previewRows(params.values)}`,
      ),
    doneText: (params) => SHEETS_TEXTS.updateDone(titleOf(params), params.sheet, params.range),
  },
  async run(ctx, params) {
    const result = await ctx.client.updateValues(
      fileOf(ctx).externalId,
      a1(params.sheet, params.range),
      params.values,
      ctx.signal,
    );
    if (!result.ok) {
      return result.code === 'bad_range' ? sheetMissing(ctx, params.sheet) : failure(result.code);
    }
    return { ok: true, text: SHEETS_TEXTS.updated(result.value.updatedCells, params.sheet) };
  },
};

export const SHEETS_TOOLS = [
  sheetsListFiles,
  sheetsReadRange,
  sheetsDraftAppendRows,
  sheetsDraftUpdateCells,
  sheetsAppendRows,
  sheetsUpdateCells,
] as const;

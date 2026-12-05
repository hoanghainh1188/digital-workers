import type { GrantLevel } from '@dw/core/approvals';

/** Vietnamese texts of the Google Sheets tools (labels, summaries, results). */
export const SHEETS_TEXTS = {
  labels: {
    draft: 'ghi nháp vào Google Sheets',
    append: 'thêm dòng vào Google Sheets',
    update: 'sửa ô trên Google Sheets',
  },
  levels: { read: 'đọc', draft: 'soạn nháp', write: 'ghi' } satisfies Record<GrantLevel, string>,
  unknownFile: 'file Google Sheets',
  fileLine: (id: string, level: string) => `File ${id} — quyền: ${level}`,
  sheetsLine: (sheets: readonly string[]) => `Các trang: ${sheets.join(', ')}`,
  readHeader: (sheet: string, range: string) => `Trang: ${sheet} · Dải: ${range}`,
  moreRows: (n: number) => `… và ${n} dòng nữa`,
  draftTarget: (file: string) => `Ghi nháp vào ${file} · trang nháp của worker`,
  appendTarget: (file: string, sheet: string) => `Thêm dòng vào ${file} · trang ${sheet}`,
  updateTarget: (file: string, sheet: string, range: string) =>
    `Ghi vào ${file} · trang ${sheet} · ${range}`,
  draftDone: (rows: number, file: string) => `Đã ghi nháp ${rows} dòng vào ${file}.`,
  writeDone: (rows: number, file: string, sheet: string) =>
    `Đã thêm ${rows} dòng vào ${file} · trang ${sheet}.`,
  updateDone: (file: string, sheet: string, range: string) =>
    `Đã ghi vào ${file} · trang ${sheet} · ${range}.`,
  appended: (rows: number, sheet: string) => `Đã thêm ${rows} dòng vào trang ${sheet}.`,
  updated: (cells: number, sheet: string) => `Đã ghi ${cells} ô vào trang ${sheet}.`,
} as const;

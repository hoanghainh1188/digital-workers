/** A1 notation helpers for Google Sheets ranges. */

/** `'Tháng 12'!A1:D20` — quotes doubled as Google wants. */
export function a1(sheet: string, range?: string): string {
  const quoted = `'${sheet.replace(/'/g, "''")}'`;
  return range ? `${quoted}!${range}` : quoted;
}

const COLUMN = /^([A-Z]*)(\d*)$/;

function columnIndex(letters: string): number {
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

export function columnLetters(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface A1Box {
  readonly sheet: string;
  readonly col: number;
  readonly row: number;
  readonly endCol: number | null;
  readonly endRow: number | null;
}

/** Parses `'Tháng 12'!A1:D20` (also `A:A`, `3:5`, a bare quoted sheet). */
export function parseA1(range: string): A1Box | null {
  const bang = range.lastIndexOf('!');
  const rawSheet = bang === -1 ? range : range.slice(0, bang);
  const cells = bang === -1 ? '' : range.slice(bang + 1).toUpperCase();
  const sheet = rawSheet.startsWith("'") ? rawSheet.slice(1, -1).replace(/''/g, "'") : rawSheet;
  if (!cells) return { sheet, col: 0, row: 0, endCol: null, endRow: null };
  const [start = '', end] = cells.split(':');
  const s = COLUMN.exec(start);
  const e = end === undefined ? s : COLUMN.exec(end);
  if (!s || !e) return null;
  return {
    sheet,
    col: s[1] ? columnIndex(s[1]) : 0,
    row: s[2] ? Number(s[2]) - 1 : 0,
    endCol: e[1] ? columnIndex(e[1]) : null,
    endRow: e[2] ? Number(e[2]) - 1 : null,
  };
}

/** Longest sheet name Google Sheets accepts. */
export const MAX_SHEET_TITLE = 100;

/** Characters Google forbids in sheet names. */
const FORBIDDEN = /['[\]:*?/\\]/g;

/**
 * The worker's own draft sheet in a file (design D7, 0.2 #210): "Nháp – <name> (<id4>)". The
 * name is cleaned and cut so the whole title fits 100 characters; the id part always stays,
 * so two workers whose names clean to the same text never share a sheet.
 */
export function draftSheetTitle(workerName: string, workerId: string): string {
  const prefix = 'Nháp – ';
  const suffix = ` (${workerId.replace(/-/g, '').slice(0, 4)})`;
  const room = MAX_SHEET_TITLE - prefix.length - suffix.length;
  const name = workerName.replace(FORBIDDEN, '').replace(/\s+/g, ' ').trim();
  const cut = Array.from(name).slice(0, room).join('').trim();
  return `${prefix}${cut || 'worker'}${suffix}`;
}

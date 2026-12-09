/**
 * Line diff of a script against the version in use (change add-skill-scripts D8). Written here
 * on purpose: no diff library (CLAUDE.md "Thư viện được phép"). Longest common subsequence
 * with one table; files too large for it are shown as "all removed, all added".
 */

export type DiffOp = 'same' | 'add' | 'del';

export interface DiffLine {
  readonly op: DiffOp;
  readonly text: string;
  /** Line number in the new file (same / add), else null. */
  readonly line: number | null;
}

export interface LineDiff {
  readonly added: number;
  readonly removed: number;
  readonly lines: readonly DiffLine[];
}

/** Cells of the LCS table (≈ 2.000 × 2.000 lines). */
const MAX_CELLS = 4_000_000;

export function splitScriptLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => line.replace(/\r$/, ''));
}

export function lineDiff(before: string, after: string): LineDiff {
  const a = splitScriptLines(before);
  const b = splitScriptLines(after);
  const ops = (a.length + 1) * (b.length + 1) > MAX_CELLS ? replaceAll(a, b) : lcs(a, b);
  let line = 0;
  const lines = ops.map(({ op, text }) => {
    if (op !== 'del') line += 1;
    return { op, text, line: op === 'del' ? null : line };
  });
  return {
    added: lines.filter((item) => item.op === 'add').length,
    removed: lines.filter((item) => item.op === 'del').length,
    lines,
  };
}

type Step = { readonly op: DiffOp; readonly text: string };

function replaceAll(a: readonly string[], b: readonly string[]): Step[] {
  return [
    ...a.map((text) => ({ op: 'del' as const, text })),
    ...b.map((text) => ({ op: 'add' as const, text })),
  ];
}

function lcs(a: readonly string[], b: readonly string[]): Step[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  const steps: Step[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      steps.push({ op: 'same', text: a[i] ?? '' });
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) {
      steps.push({ op: 'del', text: a[i] ?? '' });
      i += 1;
    } else {
      steps.push({ op: 'add', text: b[j] ?? '' });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) steps.push({ op: 'del', text: a[i] ?? '' });
  for (; j < b.length; j += 1) steps.push({ op: 'add', text: b[j] ?? '' });
  return steps;
}

import { createHash } from 'node:crypto';
import { EXCERPT_MAX, type Finding, type RuleId, type Severity } from '@dw/core/review';
import { SCANNER_VERSION } from './version.ts';

/**
 * Builds a finding with a stable id: a short hash of the scanner version, rule, scope, path,
 * line and column (D3) — the same content scanned twice gives the same id; a rescan with other
 * content or another scanner version gives new ids, so old acknowledgements lapse (D6).
 */
export interface FindingInput {
  readonly ruleId: RuleId;
  readonly severity: Severity;
  readonly scope: string;
  readonly path?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
  readonly excerpt?: string | undefined;
  readonly params?: Readonly<Record<string, string>> | undefined;
}

export function finding(input: FindingInput): Finding {
  const key = [
    SCANNER_VERSION,
    input.ruleId,
    input.scope,
    input.path ?? '',
    input.line ?? '',
    input.column ?? '',
    input.params ? JSON.stringify(input.params) : '',
  ].join('\u0000');
  const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
  return {
    id,
    ruleId: input.ruleId,
    severity: input.severity,
    scope: input.scope,
    ...(input.path === undefined ? {} : { path: input.path }),
    ...(input.line === undefined ? {} : { line: input.line }),
    ...(input.excerpt === undefined ? {} : { excerpt: clip(input.excerpt) }),
    ...(input.params === undefined ? {} : { params: input.params }),
  };
}

/** At most EXCERPT_MAX characters (spec "Mức nghiêm trọng của phát hiện"). */
export function clip(text: string): string {
  const chars = [...text.trim()];
  if (chars.length <= EXCERPT_MAX) return chars.join('');
  return `${chars.slice(0, EXCERPT_MAX - 1).join('')}…`;
}

/** A window of the line around `index` so the excerpt shows the match. */
export function around(line: string, index: number, length: number): string {
  const chars = [...line];
  if (chars.length <= EXCERPT_MAX) return line;
  const start = Math.max(0, Math.min(index - 30, chars.length - EXCERPT_MAX));
  return chars.slice(start, start + Math.max(EXCERPT_MAX, length)).join('');
}

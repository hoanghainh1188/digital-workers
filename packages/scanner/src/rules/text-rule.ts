import type { Finding, RuleId, Severity } from '@dw/core/review';
import { around, finding } from '../finding.ts';
import { maskSecrets } from '../mask.ts';
import { splitLines } from '../normalize.ts';
import type { RuleInput, RuleTarget, ScanRule, TextInput } from '../types.ts';

export interface LineHit {
  readonly column: number;
  /** Excerpt before secret masking; null = the line around the hit. */
  readonly excerpt?: string;
  readonly length?: number;
  readonly params?: Readonly<Record<string, string>>;
}

/** A rule that looks at one line at a time (most text and script rules). */
export function lineRule(spec: {
  readonly id: RuleId;
  readonly severity: Severity;
  readonly targets: readonly RuleTarget[];
  readonly skipComments?: boolean;
  hits(line: string, lineIndex: number, input: TextInput): readonly LineHit[];
}): ScanRule {
  return {
    id: spec.id,
    targets: spec.targets,
    run(input: RuleInput): readonly Finding[] {
      if (input.target === 'package') return [];
      const out: Finding[] = [];
      splitLines(input.text).forEach((line, index) => {
        if (spec.skipComments && /^\s*#/.test(line)) return;
        for (const hit of spec.hits(line, index, input)) {
          const raw = hit.excerpt ?? around(line, hit.column, hit.length ?? 0);
          out.push(
            finding({
              ruleId: spec.id,
              severity: spec.severity,
              scope: input.scope,
              path: input.path,
              line: index + 1,
              column: hit.column,
              excerpt: maskSecrets(raw),
              params: hit.params,
            }),
          );
        }
      });
      return out;
    },
  };
}

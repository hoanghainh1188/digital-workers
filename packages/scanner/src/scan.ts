import type { Finding } from '@dw/core/review';
import { RULES } from './rules/index.ts';
import { isBinaryPath, isScriptPath } from './rules/package.ts';
import type { RuleTarget, ScanContext, ScanFile, ScanRule } from './types.ts';

const decoder = new TextDecoder();

function byPosition(a: Finding, b: Finding): number {
  const path = (a.path ?? '').localeCompare(b.path ?? '');
  if (path !== 0) return path;
  const line = (a.line ?? 0) - (b.line ?? 0);
  if (line !== 0) return line;
  const rule = a.ruleId.localeCompare(b.ruleId);
  return rule !== 0 ? rule : a.id.localeCompare(b.id);
}

/** Sorted, one finding per id: the same content always gives the same list (spec). */
export function settle(findings: readonly Finding[]): readonly Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const item of [...findings].sort(byPosition)) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

const rulesFor = (target: RuleTarget, rules: readonly ScanRule[]): readonly ScanRule[] =>
  rules.filter((rule) => rule.targets.includes(target));

function scanText(
  target: 'text' | 'script',
  scope: string,
  path: string,
  text: string,
  ctx: ScanContext,
  rules: readonly ScanRule[],
): Finding[] {
  return rulesFor(target, rules).flatMap((rule) => [
    ...rule.run({ target, scope, path, text, ctx }),
  ]);
}

/**
 * Scans a skill version: SKILL.md (frontmatter included) and every text file with the text
 * rules, files in `scripts/` also with the script rules, then the package rules (D3).
 * `scope` is `skill:<versionId>`.
 */
export function scanSkillVersion(
  files: readonly ScanFile[],
  ctx: ScanContext,
  scope: string,
  rules: readonly ScanRule[] = RULES,
): readonly Finding[] {
  const findings: Finding[] = [];
  for (const file of files) {
    if (isBinaryPath(file.path)) continue;
    const text = decoder.decode(file.bytes);
    findings.push(...scanText('text', scope, file.path, text, ctx, rules));
    if (isScriptPath(file.path)) {
      findings.push(
        ...scanText('script', scope, file.path, text, ctx, rules).filter(
          // Text rules that also target scripts already ran above.
          (item) => !rulesFor('text', rules).some((rule) => rule.id === item.ruleId),
        ),
      );
    }
  }
  for (const rule of rulesFor('package', rules)) {
    findings.push(...rule.run({ target: 'package', scope, files }));
  }
  return settle(findings);
}

export interface WorkerConfigText {
  readonly jobDescription: string;
  /** The voice the worker's owner wrote; null when a preset voice is used. */
  readonly customVoice: string | null;
}

/** Scans the job description and the hand-written voice with the text rules (spec). */
export function scanWorkerConfig(
  worker: WorkerConfigText,
  ctx: ScanContext,
  rules: readonly ScanRule[] = RULES,
): readonly Finding[] {
  const findings = scanText('text', 'worker', 'job_description', worker.jobDescription, ctx, rules);
  if (worker.customVoice) {
    findings.push(...scanText('text', 'worker', 'voice', worker.customVoice, ctx, rules));
  }
  return settle(findings);
}

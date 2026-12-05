import type { GrantLevel } from '../approvals/actions.ts';
import type { RiskLevel } from '../skills/assignment-rules.ts';

/**
 * Scanner rule ids and finding shape (change add-review-and-scanner D3, 0.2 #229). The ids are
 * stable data: a Vietnamese sentence for each lives in `texts.vi.ts`. Adding a rule = an id
 * here + a sentence + the rule in `packages/scanner` + a higher `SCANNER_VERSION`.
 */
export const RULE_IDS = [
  'prompt_injection',
  'hidden_chars',
  'exfil_endpoint',
  'external_link',
  'external_email',
  'secret',
  'pii',
  'executable_file',
  'script_shell',
  'script_eval',
  'script_network',
  'script_env',
  'script_path',
  'script_import',
  'unscanned_binary',
  'excess_grant',
] as const;
export type RuleId = (typeof RULE_IDS)[number];

export const SEVERITIES = ['low', 'medium', 'high'] as const;
export type Severity = (typeof SEVERITIES)[number];

/**
 * One finding. `excerpt` is already masked (secrets keep 4 characters, PII hides the middle,
 * hidden characters are `U+XXXX`): a finding never holds the value it found.
 */
export interface Finding {
  readonly id: string;
  readonly ruleId: RuleId;
  readonly severity: Severity;
  /** What was scanned: `skill:<versionId>`, `worker`, `grant:<resourceId>`. */
  readonly scope: string;
  readonly path?: string;
  readonly line?: number;
  readonly excerpt?: string;
  readonly params?: Readonly<Record<string, string>>;
}

export const EXCERPT_MAX = 120;

/**
 * Words a connector declares for the excess-grant check (D4, FR-07-05): nouns name the
 * connector's data, verbs say what level the job needs.
 */
export interface ReviewKeywords {
  readonly nouns: readonly string[];
  readonly verbs: Readonly<Record<GrantLevel, readonly string[]>>;
}

const RISK_RANK: Readonly<Record<RiskLevel, number>> = { low: 0, medium: 1, high: 2 };

export function riskRank(risk: RiskLevel): number {
  return RISK_RANK[risk];
}

/** The higher of the levels; `low` for none. */
export function maxRisk(...levels: readonly (RiskLevel | null | undefined)[]): RiskLevel {
  let best: RiskLevel = 'low';
  for (const level of levels) {
    if (level && RISK_RANK[level] > RISK_RANK[best]) best = level;
  }
  return best;
}

/** Findings that need an acknowledgement in a full review (D6): medium and high. */
export function notableFindings(findings: readonly Finding[]): readonly Finding[] {
  return findings.filter((finding) => finding.severity !== 'low');
}

export function countBySeverity(findings: readonly Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { low: 0, medium: 0, high: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return counts;
}

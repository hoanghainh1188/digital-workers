import type { Finding } from '@dw/core/review';
import { RISK_LEVELS, type RiskLevel } from '@dw/core/skills';
import {
  computeRisk,
  READ_WORDS,
  type ScanContext,
  type ScanFile,
  scanSkillVersion,
  WRITE_WORDS,
} from '@dw/scanner';

export { READ_WORDS, RISK_LEVELS, type RiskLevel, WRITE_WORDS };

/** No company facts: every outside email counts (suggestion only; the review uses real ones). */
const NO_CONTEXT: ScanContext = { memberEmails: [] };

/**
 * The risk floor of a skill version (change add-review-and-scanner D5, replaces #056's
 * suggestion): the scanner's findings, scripts and the old word rules. The author picks a
 * level ≥ this; Owner / Admin decide ≥ the review's.
 */
export function suggestRisk(input: {
  hasScripts: boolean;
  body: string;
  findings?: readonly Finding[];
}): RiskLevel {
  return computeRisk({
    findings: input.findings ?? [],
    hasScripts: input.hasScripts,
    skillTexts: [input.body],
  });
}

/** Scans a version's files (scope `skill:<id>`); the caller passes real company facts. */
export function scanFiles(
  files: readonly ScanFile[],
  scope: string,
  ctx: ScanContext = NO_CONTEXT,
): readonly Finding[] {
  return scanSkillVersion(files, ctx, scope);
}

/** Script skills are always high (#056, FR-03-06): the api checks this on submit and approve. */
export function riskAllowed(risk: RiskLevel, hasScripts: boolean): boolean {
  return !hasScripts || risk === 'high';
}

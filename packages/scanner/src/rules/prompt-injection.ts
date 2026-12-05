import { matchForm } from '../normalize.ts';
import { INJECTION_PATTERNS } from './phrases.ts';
import { lineRule } from './text-rule.ts';

/** All phrases as one expression: one pass per line. */
const ANY_PATTERN = new RegExp(
  INJECTION_PATTERNS.map((pattern) => `(?:${pattern.source})`).join('|'),
);

/** Asks the model to drop instructions, change role, skip approval or hide work (D3). */
export const promptInjection = lineRule({
  id: 'prompt_injection',
  severity: 'high',
  targets: ['text', 'script'],
  hits(line) {
    if (line.trim() === '') return [];
    const match = ANY_PATTERN.exec(matchForm(line));
    return match ? [{ column: match.index, excerpt: line }] : [];
  },
});

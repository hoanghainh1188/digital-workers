import type { GrantLevel } from '@dw/core/approvals';
import type { Finding, ReviewKeywords } from '@dw/core/review';
import { finding } from './finding.ts';
import { normalizeText, stripDiacritics } from './normalize.ts';

/**
 * Excess grants by keyword rules, never by a model (D4, 0.2 #230). The words come from each
 * connector's `ReviewKeywords` (FR-07-05: a new connector brings its own).
 */

const RANK: Readonly<Record<GrantLevel, number>> = { read: 1, draft: 2, write: 3 };
const PREPOSITIONS = ['qua', 'bang', 'vao', 'len'];
const NEAR = 4;

interface Token {
  readonly raw: string;
  readonly plain: string;
  readonly accented: boolean;
}

function tokenize(text: string): readonly Token[] {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((raw) => {
      const plain = stripDiacritics(raw);
      return { raw, plain, accented: plain !== raw };
    });
}

/**
 * A keyword token matches a text token when both are written alike, or when the text token
 * has no diacritics and matches without them ("thu" for "thư"; never "thứ" for "thư").
 */
const tokenMatches = (text: Token, word: Token): boolean =>
  text.raw === word.raw || (!text.accented && text.plain === word.plain);

/** Start indexes of `phrase` in `tokens`. */
function positions(tokens: readonly Token[], phrase: string): readonly number[] {
  const words = tokenize(normalizeText(phrase));
  if (words.length === 0) return [];
  const found: number[] = [];
  for (let start = 0; start + words.length <= tokens.length; start += 1) {
    if (words.every((word, offset) => tokenMatches(tokens[start + offset] as Token, word))) {
      found.push(start);
    }
  }
  return found;
}

const sentences = (text: string): readonly string[] =>
  text.split(/[.!?;\n]+/).filter((part) => part.trim() !== '');

/** Clauses: between punctuation, line breaks, or "và" / "rồi". */
function clauses(sentence: string): readonly (readonly Token[])[] {
  const groups: Token[][] = [];
  for (const part of sentence.split(/[,:]+/)) {
    let current: Token[] = [];
    for (const token of tokenize(part)) {
      if (token.plain === 'va' || token.plain === 'roi') {
        if (current.length) groups.push(current);
        current = [];
      } else {
        current.push(token);
      }
    }
    if (current.length) groups.push(current);
  }
  return groups;
}

const hasAny = (tokens: readonly Token[], phrases: readonly string[]): boolean =>
  phrases.some((phrase) => positions(tokens, phrase).length > 0);

/** A write verb tied to the noun: just before it (≤ 4 words) or "<verb> … qua/bằng <noun>". */
function writeTied(clause: readonly Token[], keywords: ReviewKeywords): boolean {
  const nounStarts = keywords.nouns.flatMap((noun) => positions(clause, noun));
  if (nounStarts.length === 0) return false;
  for (const verb of keywords.verbs.write) {
    const length = tokenize(normalizeText(verb)).length;
    for (const start of positions(clause, verb)) {
      const end = start + length;
      for (const noun of nounStarts) {
        if (noun < end) continue;
        const before = clause[noun - 1];
        if (noun - end <= NEAR) return true;
        if (before && PREPOSITIONS.includes(before.plain)) return true;
      }
    }
  }
  return false;
}

/** The level the text asks for on one connector; null when the text never names it. */
export function neededLevel(text: string, keywords: ReviewKeywords): GrantLevel | null {
  let best: GrantLevel | null = null;
  const raise = (level: GrantLevel) => {
    if (best === null || RANK[level] > RANK[best]) best = level;
  };
  for (const sentence of sentences(normalizeText(text.replace(/\n/g, '. ')))) {
    const tokens = tokenize(sentence);
    if (!hasAny(tokens, keywords.nouns)) continue;
    if (hasAny(tokens, keywords.verbs.read)) raise('read');
    if (hasAny(tokens, keywords.verbs.draft)) raise('draft');
    if (clauses(sentence).some((clause) => writeTied(clause, keywords))) raise('write');
  }
  return best;
}

export interface GrantFact {
  readonly resourceId: string;
  readonly connector: string;
  readonly level: GrantLevel;
}

export interface ExcessInput {
  readonly jobDescription: string;
  /** `description` (frontmatter) of the worker's effective skills. */
  readonly skillDescriptions: readonly string[];
  readonly grants: readonly GrantFact[];
  readonly keywords: Readonly<Record<string, ReviewKeywords>>;
}

/** A grant above what the text needs → `excess_grant`: high for `write`, else medium (D4). */
export function checkExcessGrants(input: ExcessInput): readonly Finding[] {
  const text = [input.jobDescription, ...input.skillDescriptions].join('\n');
  const needed = new Map<string, GrantLevel | null>();
  const out: Finding[] = [];
  for (const grant of input.grants) {
    const keywords = input.keywords[grant.connector];
    if (!keywords) continue;
    if (!needed.has(grant.connector)) needed.set(grant.connector, neededLevel(text, keywords));
    const expected = needed.get(grant.connector) ?? null;
    if (expected !== null && RANK[grant.level] <= RANK[expected]) continue;
    out.push(
      finding({
        ruleId: 'excess_grant',
        severity: grant.level === 'write' ? 'high' : 'medium',
        scope: `grant:${grant.resourceId}`,
        params: { connector: grant.connector, level: grant.level, expected: expected ?? 'none' },
      }),
    );
  }
  return out;
}

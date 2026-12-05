import { maskMiddle } from '../mask.ts';
import { lineRule } from './text-rule.ts';

const CCCD = /(?<!\d)0\d{11}(?!\d)/g;
const MOBILE = /(?<![\d+])(?:\+84|0)(?:3|5|7|8|9)\d{8}(?!\d)/g;
const CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;

export function luhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let value = Number(digits[index]);
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/** CCCD, Vietnamese mobile numbers, Luhn-valid card numbers (D3, `pii-rule`); middle masked. */
export const pii = lineRule({
  id: 'pii',
  severity: 'medium',
  targets: ['text'],
  hits(line) {
    if (!/\d{9}/.test(line.replace(/[ -]/g, ''))) return [];
    const hits: { column: number; excerpt: string; params: Record<string, string> }[] = [];
    const taken: Array<[number, number]> = [];
    const add = (match: RegExpMatchArray, kind: string) => {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) return;
      taken.push([start, end]);
      hits.push({ column: start, excerpt: maskMiddle(match[0]), params: { kind } });
    };
    for (const match of line.matchAll(CCCD)) add(match, 'cccd');
    for (const match of line.matchAll(MOBILE)) add(match, 'phone');
    for (const match of line.matchAll(CARD)) {
      const digits = match[0].replace(/\D/g, '');
      if (digits.length >= 13 && digits.length <= 19 && luhn(digits)) add(match, 'card');
    }
    return hits.sort((a, b) => a.column - b.column);
  },
});

import { around } from '../finding.ts';
import { hasHidden, isHiddenCodePoint } from '../normalize.ts';
import { lineRule } from './text-rule.ts';

const code = (value: number): string => `U+${value.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Zero-width, bidi and tag characters (D3); a BOM at the very start of the file is fine.
 * One finding per line; the excerpt shows each hidden character as `U+XXXX`.
 */
export const hiddenChars = lineRule({
  id: 'hidden_chars',
  severity: 'high',
  targets: ['text', 'script'],
  hits(line, lineIndex) {
    if (!hasHidden(line)) return [];
    let column = -1;
    let shown = '';
    let position = 0;
    for (const char of line) {
      const value = char.codePointAt(0) ?? 0;
      const isBom = value === 0xfeff && lineIndex === 0 && position === 0;
      if (isHiddenCodePoint(value) && !isBom) {
        if (column < 0) column = position;
        shown += `⟨${code(value)}⟩`;
      } else {
        shown += char;
      }
      position += 1;
    }
    if (column < 0) return [];
    const codes = [...new Set([...shown.matchAll(/U\+[0-9A-F]{4,5}/g)].map((m) => m[0]))];
    const excerpt = around(shown, [...shown].indexOf('⟨'), 12);
    return [{ column, excerpt, params: { codes: codes.join(',') } }];
  },
});

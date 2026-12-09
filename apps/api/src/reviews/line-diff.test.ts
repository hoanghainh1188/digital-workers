import { describe, expect, it } from 'vitest';
import { lineDiff } from './line-diff.ts';

describe('lineDiff', () => {
  it('counts added and removed lines', () => {
    const diff = lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n');
    expect({ added: diff.added, removed: diff.removed }).toEqual({ added: 2, removed: 1 });
    expect(diff.lines.map((line) => `${line.op}:${line.text}:${line.line}`)).toEqual([
      'same:a:1',
      'del:b:null',
      'add:B:2',
      'same:c:3',
      'add:d:4',
    ]);
  });

  it('same text → nothing changed; empty before → all added', () => {
    expect(lineDiff('x\ny', 'x\ny\n')).toMatchObject({ added: 0, removed: 0 });
    expect(lineDiff('', 'x\ny')).toMatchObject({ added: 2, removed: 0 });
  });
});

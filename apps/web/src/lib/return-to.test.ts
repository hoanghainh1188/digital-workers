import { describe, expect, it } from 'vitest';
import { safeReturnPath } from './return-to.ts';

describe('safeReturnPath', () => {
  it('keeps a path on this site, with its query', () => {
    expect(safeReturnPath('/files/a/b')).toBe('/files/a/b');
    expect(safeReturnPath('/reviews?tab=pending')).toBe('/reviews?tab=pending');
  });

  it.each([
    undefined,
    '',
    'files/a',
    '//evil.example/x',
    '/\\evil.example',
    'https://evil.example/',
    'javascript:alert(1)',
    '/a\nb',
    `/${'a'.repeat(600)}`,
  ])('falls back to / for %j', (raw) => {
    expect(safeReturnPath(raw)).toBe('/');
  });
});

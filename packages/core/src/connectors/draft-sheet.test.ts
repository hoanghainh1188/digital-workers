import { describe, expect, it } from 'vitest';
import { draftSheetTitle, MAX_SHEET_TITLE } from './draft-sheet.ts';

describe('draft sheet title (D7, 0.2 #210)', () => {
  it('adds the first 4 characters of the worker id', () => {
    expect(draftSheetTitle('Mai', 'a1b2c3d4-0000-4000-8000-000000000000')).toBe(
      'Nháp – Mai (a1b2)',
    );
  });

  it('keeps two workers apart when their names clean to the same text', () => {
    const one = draftSheetTitle('Mai', 'a1b2c3d4-0000-4000-8000-000000000000');
    const two = draftSheetTitle('Mai?', 'ffff0000-0000-4000-8000-000000000000');
    expect(two).toBe('Nháp – Mai (ffff)');
    expect(one).not.toBe(two);
  });

  it('cuts a long name but keeps the id part, within 100 characters', () => {
    const title = draftSheetTitle(
      'Tên rất dài '.repeat(20),
      'a1b2c3d4-0000-4000-8000-000000000000',
    );
    expect(Array.from(title).length).toBeLessThanOrEqual(MAX_SHEET_TITLE);
    expect(title.endsWith(' (a1b2)')).toBe(true);
  });

  it('removes the characters Google forbids', () => {
    expect(draftSheetTitle("Bé [Na]: 'kho'/*?\\", 'a1b2c3d4-0000')).toBe('Nháp – Bé Na kho (a1b2)');
  });
});

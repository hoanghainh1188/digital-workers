import { describe, expect, it } from 'vitest';
import { dispositionFilename, runFilePath } from './run-files.ts';

describe('run files', () => {
  it('builds the API path', () => {
    expect(runFilePath('r1', 'f1')).toBe('/api/skill-runs/r1/files/f1');
  });

  it('reads the UTF-8 file name first, then the plain one', () => {
    expect(
      dispositionFilename(
        `attachment; filename="bang-luong.xlsx"; filename*=UTF-8''b%E1%BA%A3ng%20l%C6%B0%C6%A1ng.xlsx`,
        'file',
      ),
    ).toBe('bảng lương.xlsx');
    expect(dispositionFilename('attachment; filename="a.csv"', 'file')).toBe('a.csv');
    expect(dispositionFilename("attachment; filename*=UTF-8''%E0%A4%A", 'file')).toBe('file');
    expect(dispositionFilename(null, 'file')).toBe('file');
  });
});

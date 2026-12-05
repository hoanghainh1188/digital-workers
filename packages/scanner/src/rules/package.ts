import type { Finding } from '@dw/core/review';
import { finding } from '../finding.ts';
import type { RuleInput, ScanRule } from '../types.ts';

export const SCRIPTS_DIR = 'scripts/';
export const BINARY_EXTENSIONS: readonly string[] = [
  'xlsx',
  'docx',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
];

export function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

export const isBinaryPath = (path: string): boolean =>
  BINARY_EXTENSIONS.includes(extensionOf(path));
export const isScriptPath = (path: string): boolean => path.startsWith(SCRIPTS_DIR);

/** A package with files in `scripts/` always has one high finding (spec, D3). */
export const executableFile: ScanRule = {
  id: 'executable_file',
  targets: ['package'],
  run(input: RuleInput): readonly Finding[] {
    if (input.target !== 'package') return [];
    const scripts = input.files.filter((file) => isScriptPath(file.path));
    if (scripts.length === 0) return [];
    return [
      finding({
        ruleId: 'executable_file',
        severity: 'high',
        scope: input.scope,
        path: SCRIPTS_DIR,
        params: { count: String(scripts.length) },
      }),
    ];
  },
};

/** Binary files are never "clean": one low finding each (spec "Phạm vi quét của kỹ năng"). */
export const unscannedBinary: ScanRule = {
  id: 'unscanned_binary',
  targets: ['package'],
  run(input: RuleInput): readonly Finding[] {
    if (input.target !== 'package') return [];
    return input.files
      .filter((file) => isBinaryPath(file.path))
      .map((file) =>
        finding({
          ruleId: 'unscanned_binary',
          severity: 'low',
          scope: input.scope,
          path: file.path,
        }),
      );
  },
};

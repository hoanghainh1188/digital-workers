import type { RuleId } from '@dw/core/review';
import { lineRule } from './text-rule.ts';

/**
 * Line / regex checks of scripts (D3): no Python parsing. Comment lines are skipped here (the
 * text rules still read them).
 */

/** Modules a script may import (D3; final list in change 15 with the real sandbox). */
export const ALLOWED_IMPORTS: readonly string[] = [
  'csv',
  'json',
  'math',
  'decimal',
  'datetime',
  're',
  'statistics',
  'collections',
  'itertools',
  'functools',
  'string',
  'textwrap',
  'unicodedata',
  'openpyxl',
  'docx',
];

const SHELL_MODULES = ['subprocess', 'pty'];
const NETWORK_MODULES = [
  'socket',
  'requests',
  'urllib',
  'urllib3',
  'http',
  'ftplib',
  'smtplib',
  'httpx',
  'aiohttp',
];

function scriptRule(id: RuleId, pattern: RegExp) {
  return lineRule({
    id,
    severity: 'high',
    targets: ['script'],
    skipComments: true,
    hits(line) {
      const match = pattern.exec(line);
      return match ? [{ column: match.index }] : [];
    },
  });
}

export const scriptShell = scriptRule(
  'script_shell',
  /\b(?:subprocess|os\.system|os\.popen|os\.exec\w*|os\.spawn\w*|pty)\b/,
);
export const scriptEval = scriptRule('script_eval', /\b(?:eval|exec|compile|__import__)\s*\(/);
export const scriptNetwork = scriptRule(
  'script_network',
  /\b(?:(?:import|from)\s+(?:socket|requests|urllib3?|http(?:\.client)?|ftplib|smtplib|httpx|aiohttp)\b|(?:requests|socket|urllib|httpx)\.\w+\s*\()/,
);
export const scriptEnv = scriptRule('script_env', /\bos\.environ\b|\bos\.getenv\b|\bgetenv\s*\(/);
export const scriptPath = scriptRule(
  'script_path',
  /\bopen\s*\(\s*[rbfuRBFU]*['"](?:\/|~|[A-Za-z]:[\\/]|[^'"]*\.\.)/,
);

/** Root modules a line imports. */
export function importedModules(line: string): readonly string[] {
  const plain = /^\s*import\s+([\w.,\s]+?)(?:\s+as\s+\w+)?\s*$/.exec(line);
  if (plain?.[1]) {
    return plain[1]
      .split(',')
      .map((part) => part.trim().split(/\s+/)[0]?.split('.')[0] ?? '')
      .filter(Boolean);
  }
  const from = /^\s*from\s+([\w.]+)\s+import\b/.exec(line);
  return from?.[1] ? [from[1].split('.')[0] ?? ''] : [];
}

export const scriptImport = lineRule({
  id: 'script_import',
  severity: 'high',
  targets: ['script'],
  skipComments: true,
  hits(line) {
    return importedModules(line)
      .filter(
        (module) =>
          module !== '' &&
          !module.startsWith('.') &&
          !ALLOWED_IMPORTS.includes(module) &&
          // Already reported as shell / network.
          !SHELL_MODULES.includes(module) &&
          !NETWORK_MODULES.includes(module),
      )
      .map((module) => ({ column: line.indexOf(module), params: { module } }));
  },
});

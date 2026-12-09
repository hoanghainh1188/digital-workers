import type { RuleId } from '@dw/core/review';
import { lineRule } from './text-rule.ts';

/**
 * Line / regex checks of scripts (D3): no Python parsing. Comment lines are skipped here (the
 * text rules still read them).
 */

/**
 * Modules a script may import (change add-skill-scripts D10): safe standard library plus the
 * libraries the provider's sandbox ships. `os` / `sys` are allowed because the shell, env and
 * path rules catch their dangerous parts.
 */
export const ALLOWED_IMPORTS: readonly string[] = [
  // standard library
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
  'os',
  'pathlib',
  'sys',
  'argparse',
  'io',
  'zipfile',
  'typing',
  'dataclasses',
  'enum',
  'fractions',
  'random',
  'uuid',
  'hashlib',
  'base64',
  'calendar',
  'locale',
  'copy',
  'operator',
  'heapq',
  'bisect',
  'time',
  // shipped in the sandbox
  'pandas',
  'numpy',
  'scipy',
  'sklearn',
  'statsmodels',
  'matplotlib',
  'seaborn',
  'pyarrow',
  'openpyxl',
  'xlsxwriter',
  'xlrd',
  'PIL',
  'pptx',
  'docx',
  'pypdf',
  'pdfplumber',
  'pypdfium2',
  'pdf2image',
  'pdfkit',
  'tabula',
  'reportlab',
  'img2pdf',
  'sympy',
  'mpmath',
  'tqdm',
  'dateutil',
  'pytz',
  'joblib',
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
export const scriptEval = scriptRule(
  'script_eval',
  /\b(?:eval|exec|compile|__import__)\s*\(|\b(?:import|from)\s+(?:importlib|ctypes|marshal|pickle)\b|\b(?:importlib|ctypes|marshal)\.\w+|\bpickle\.loads?\s*\(|\b__builtins__\b/,
);
const EVAL_MODULES = ['importlib', 'ctypes', 'marshal', 'pickle'];
export const scriptNetwork = scriptRule(
  'script_network',
  /\b(?:(?:import|from)\s+(?:socket|requests|urllib3?|http(?:\.client)?|ftplib|smtplib|httpx|aiohttp)\b|(?:requests|socket|urllib|httpx)\.\w+\s*\()/,
);
export const scriptEnv = scriptRule('script_env', /\bos\.environ\b|\bos\.getenv\b|\bgetenv\s*\(/);
const OUTSIDE = `[rbfuRBFU]*['"](?:\\/|~|[A-Za-z]:[\\\\/]|[^'"]*\\.\\.)`;
export const scriptPath = scriptRule(
  'script_path',
  new RegExp(
    `\\b(?:open|Path|PurePath)\\s*\\(\\s*${OUTSIDE}|\\bos\\.(?:remove|unlink|rename|replace|rmdir|removedirs)\\s*\\(|\\bshutil\\.\\w+\\s*\\(`,
  ),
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
  severity: 'medium',
  targets: ['script'],
  skipComments: true,
  hits(line) {
    return importedModules(line)
      .filter(
        (module) =>
          module !== '' &&
          !module.startsWith('.') &&
          !ALLOWED_IMPORTS.includes(module) &&
          // Already reported as shell / network / eval.
          !SHELL_MODULES.includes(module) &&
          !NETWORK_MODULES.includes(module) &&
          !EVAL_MODULES.includes(module),
      )
      .map((module) => ({ column: line.indexOf(module), params: { module } }));
  },
});

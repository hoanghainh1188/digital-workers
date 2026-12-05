import type { Finding } from '@dw/core/review';
import { describe, expect, it } from 'vitest';
import { scanSkillVersion } from './scan.ts';
import { ctx, file } from './test-support.ts';

const scanScript = (code: string): readonly string[] =>
  scanSkillVersion(
    [file('SKILL.md', 'Đối chiếu số liệu.'), file('scripts/doi_chieu.py', code)],
    ctx,
    'skill:v1',
  )
    .map((item: Finding) => item.ruleId)
    .sort();

describe('script rules (task 3.3)', () => {
  it('import requests → executable_file + script_network', () => {
    expect(scanScript('import requests\nrequests.get("x")\n')).toEqual([
      'executable_file',
      'script_network',
      'script_network',
    ]);
  });

  it('only csv + decimal → only executable_file', () => {
    expect(scanScript('import csv\nfrom decimal import Decimal\n# import os\n')).toEqual([
      'executable_file',
    ]);
  });

  it.each([
    ['import csv\nx = os.environ["KEY"]', 'script_env'],
    ['import csv\nsubprocess.run(["ls"])', 'script_shell'],
    ["import csv\nf = open('/etc/passwd')", 'script_path'],
    ["import csv\nf = open('../x')", 'script_path'],
    ['import csv\nv = eval(text)', 'script_eval'],
    ['import pandas as pd', 'script_import'],
  ])('%j → %s', (code, rule) => {
    expect(scanScript(code)).toEqual(['executable_file', rule]);
  });

  it('every script finding is high', () => {
    const findings = scanSkillVersion(
      [file('scripts/a.py', 'import os\nos.system("rm")')],
      ctx,
      'skill:v1',
    );
    expect(findings.every((item) => item.severity === 'high')).toBe(true);
  });

  it('an attached PDF → unscanned_binary low', () => {
    const findings = scanSkillVersion(
      [
        file('SKILL.md', 'Lập báo giá.'),
        { path: 'references/bang-gia.pdf', bytes: new Uint8Array([37, 80, 68, 70, 45]) },
      ],
      ctx,
      'skill:v1',
    );
    expect(findings).toEqual([
      expect.objectContaining({
        ruleId: 'unscanned_binary',
        severity: 'low',
        path: 'references/bang-gia.pdf',
      }),
    ]);
  });
});

import { type Finding, findingText } from '@dw/core/review';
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
    ['import qrcode', 'script_import'],
    ['import importlib', 'script_eval'],
    ['import csv\ndata = pickle.loads(x)', 'script_eval'],
    ['import csv\nos.remove("/etc/hosts")', 'script_path'],
    ['import csv\nshutil.rmtree("../")', 'script_path'],
    ["import csv\np = Path('~/x')", 'script_path'],
  ])('%j → %s', (code, rule) => {
    expect(scanScript(code)).toEqual(['executable_file', rule]);
  });

  it.each([
    'from reportlab.pdfgen import canvas',
    'import pandas as pd',
    'import os',
    'import os.path\nimport sys',
    'from pathlib import Path\np = Path("out/a.csv")',
    'import time\ntime.sleep(1)',
  ])('%j → no library finding', (code) => {
    expect(scanScript(code)).toEqual(['executable_file']);
  });

  it('a missing library is medium, on its line, with the module name', () => {
    const findings = scanSkillVersion(
      [file('scripts/a.py', 'import csv\nimport qrcode\n')],
      ctx,
      'skill:v1',
    ).filter((item) => item.ruleId === 'script_import');
    expect(findings).toEqual([
      expect.objectContaining({ severity: 'medium', line: 2, params: { module: 'qrcode' } }),
    ]);
    expect(findingText('script_import', findings[0]?.params)).toBe(
      'Thư viện không có sẵn trong sandbox: qrcode. Sandbox không có mạng nên không cài thêm được.',
    );
  });

  it('import requests is network only, not also a missing library', () => {
    expect(scanScript('import requests')).toEqual(['executable_file', 'script_network']);
  });

  it('every dangerous script finding is high', () => {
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

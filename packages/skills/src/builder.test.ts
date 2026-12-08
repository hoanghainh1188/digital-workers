import { describe, expect, it } from 'vitest';
import {
  BuilderDraft,
  buildDraft,
  findMissingMarkers,
  mergeManualEdit,
  renderSkillMd,
  skeletonDraft,
} from './builder.ts';
import { MAX_SKILL_MD_BYTES } from './limits.ts';
import { parseSkillMd } from './skill-md.ts';
import { skillTemplates } from './templates.ts';

const full: BuilderDraft = {
  name: 'xac-nhan-don-dai-ly',
  title: 'Xác nhận đơn đại lý',
  description:
    'Kiểm tồn kho, tính tiền và soạn tin xác nhận đơn cho đại lý. Dùng khi đại lý nhắn đặt hàng.',
  whenToUse: ['Đại lý nhắn đặt hàng qua Zalo hoặc Telegram.'],
  needs: ['Sheet tồn kho', 'Bảng giá đại lý `bang-gia-2026.xlsx`'],
  steps: [
    'Đọc tên hàng và số lượng.',
    'Tra tồn kho.',
    'Tính tiền theo bảng giá.',
    'Soạn tin xác nhận.',
  ],
  mustNot: ['Không tự hứa ngày giao khi hết hàng.'],
  output: ['Tin xác nhận đơn gửi cho người giao việc duyệt.'],
  missing: [],
};

const bytes = (text: string) => new TextEncoder().encode(text).length;
const valid = (text: string) => {
  const parsed = parseSkillMd(text);
  return parsed.frontmatter !== null && bytes(text) <= MAX_SKILL_MD_BYTES;
};

describe('renderSkillMd (spec "Khung SKILL.md cố định")', () => {
  it('writes frontmatter, title and the 5 sections in order', () => {
    const text = renderSkillMd(full);
    expect(text).toMatchSnapshot();
    const parsed = parseSkillMd(text);
    expect(parsed.frontmatter?.name).toBe('xac-nhan-don-dai-ly');
    expect(parsed.title).toBe('Xác nhận đơn đại lý');
    const headings = text.split('\n').filter((line) => line.startsWith('## '));
    expect(headings).toEqual([
      '## Khi nào dùng',
      '## Cần có',
      '## Các bước',
      '## Không được làm',
      '## Kết quả trả về',
    ]);
    expect(findMissingMarkers(text).count).toBe(0);
  });

  it('fixes a bad name from the proposed name', () => {
    const parsed = parseSkillMd(renderSkillMd({ ...full, name: 'Xác Nhận Đơn!!' }));
    expect(parsed.frontmatter?.name).toBe('xac-nhan-don');
  });

  it('an edit session always keeps the old name', () => {
    const text = renderSkillMd({ ...full, name: 'ten-moi' }, { fixedName: 'lap-bao-gia' });
    expect(parseSkillMd(text).frontmatter?.name).toBe('lap-bao-gia');
  });

  it('cuts a 2,000-character description to 1,024', () => {
    const parsed = parseSkillMd(renderSkillMd({ ...full, description: 'á'.repeat(2_000) }));
    expect(parsed.frontmatter?.description).toHaveLength(1_024);
  });

  it('an empty section gets a [CẦN BỔ SUNG line; gaps go at the end of their section', () => {
    const text = renderSkillMd({
      ...full,
      mustNot: [],
      missing: [{ section: 'steps', question: 'Hết hàng thì làm gì?' }],
    });
    const markers = findMissingMarkers(text);
    expect(markers).toEqual({ count: 2, sections: ['Các bước', 'Không được làm'] });
    expect(text).toContain('4. Soạn tin xác nhận.\n\n[CẦN BỔ SUNG: Hết hàng thì làm gì?]');
  });

  it('a skeleton draft is valid and every section is a gap', () => {
    const text = renderSkillMd(skeletonDraft('Khi đại lý nhắn đặt hàng, em xem tồn kho…\nrồi…'));
    expect(valid(text)).toBe(true);
    expect(parseSkillMd(text).frontmatter?.name).toBe('khi-dai-ly-nhan-dat-hang-em-xem-ton-kho');
    expect(findMissingMarkers(text).count).toBe(6);
    expect(findMissingMarkers(text).sections[0]).toBe('Đầu file');
  });

  it('keeps a 300 KB draft under 200 KB', () => {
    const big = 'x'.repeat(10_000);
    const text = renderSkillMd({ ...full, steps: Array.from({ length: 30 }, () => big) });
    expect(valid(text)).toBe(true);
  });
});

describe('buildDraft — every model output gives a valid SKILL.md (property test)', () => {
  // mulberry32: small seeded PRNG so failures are reproducible.
  const rng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const NASTY = [
    '',
    ' ',
    '---',
    '\n---\nname: evil\n---\n',
    'a: b',
    '"\'\\',
    '# tiêu đề',
    '## Các bước',
    ']',
    '\u0000\u0007\u001b\u007f\u0085\u2028\u2029\uFEFF\uFFFE\uFFFF',
    '\uD800',
    '\uDC00x',
    '😀',
    'Xác Nhận Đơn!!',
    '123',
    'true',
    'null',
    '[CẦN BỔ SUNG: x]',
  ];
  const sample = <T>(next: () => number, items: readonly T[]): T =>
    items[Math.floor(next() * items.length)] as T;

  function text(next: () => number): string {
    const roll = next();
    if (roll < 0.03) return 'ế'.repeat(100_000); // ~300 KB
    if (roll < 0.4) return sample(next, NASTY);
    const length = Math.floor(next() * 200);
    let out = '';
    for (let i = 0; i < length; i += 1) out += String.fromCharCode(Math.floor(next() * 0x10000));
    return out;
  }
  function value(next: () => number, depth = 0): unknown {
    const roll = next();
    if (roll < 0.15) return undefined;
    if (roll < 0.25) return Math.floor(next() * 1e6);
    if (roll < 0.3) return null;
    if (roll < 0.35 && depth < 2) return { x: value(next, depth + 1) };
    if (roll < 0.5 && depth < 2) {
      return Array.from({ length: Math.floor(next() * 5) }, () => value(next, depth + 1));
    }
    return text(next);
  }
  function list(next: () => number): unknown {
    if (next() < 0.15) return value(next);
    return Array.from({ length: Math.floor(next() * 8) }, () => text(next));
  }
  function output(next: () => number): unknown {
    if (next() < 0.05) return text(next);
    const draft: Record<string, unknown> = {};
    for (const key of ['name', 'title', 'description']) {
      if (next() > 0.05) draft[key] = next() < 0.9 ? text(next) : value(next);
    }
    for (const key of ['whenToUse', 'needs', 'steps', 'mustNot', 'output']) {
      if (next() > 0.05) draft[key] = list(next);
    }
    if (next() > 0.05) {
      draft.missing = Array.from({ length: Math.floor(next() * 4) }, () => ({
        section: sample(next, ['whenToUse', 'needs', 'steps', 'mustNot', 'output', 'other']),
        question: text(next),
      }));
    }
    return draft;
  }

  it('500 seeded outputs: each result parses and fits in 200 KB', () => {
    const next = rng(14);
    const previous = renderSkillMd(skeletonDraft('Xác nhận đơn đại lý'));
    let built = 0;
    for (let run = 0; run < 500; run += 1) {
      const fixedName = next() < 0.3 ? 'lap-bao-gia' : undefined;
      const raw = output(next);
      const result = buildDraft(raw, previous, { fixedName });
      if (result.ok) built += 1;
      // Data that fits the frame must always render: never fall back on it.
      expect(result.ok, `run ${run}`).toBe(BuilderDraft.safeParse(raw).success);
      expect(valid(result.skillMd), `run ${run}`).toBe(true);
      if (result.ok && fixedName) {
        expect(parseSkillMd(result.skillMd).frontmatter?.name).toBe(fixedName);
      }
    }
    expect(built).toBeGreaterThan(50);
  });

  it('data outside the frame keeps the previous draft', () => {
    const previous = renderSkillMd(full);
    expect(buildDraft('không phải JSON', previous)).toEqual({ ok: false, skillMd: previous });
    expect(buildDraft({ ...full, steps: 'một chuỗi' }, previous).ok).toBe(false);
  });
});

describe('mergeManualEdit (D1, sửa tay)', () => {
  it('keeps a section the user added; replaces the 5 frame sections', () => {
    const current = `${renderSkillMd(full)}\n## Ghi chú\n\nGọi kho trước 9 giờ.\n`;
    const rewritten = renderSkillMd({ ...full, steps: ['Bước mới.'] });
    const merged = mergeManualEdit(current, rewritten);
    expect(merged).toContain('## Ghi chú\n\nGọi kho trước 9 giờ.');
    expect(merged).toContain('1. Bước mới.');
    expect(merged).not.toContain('Tra tồn kho.');
    expect(merged.match(/^## Các bước$/gm)).toHaveLength(1);
    expect(merged.trimEnd().endsWith('Gọi kho trước 9 giờ.')).toBe(true);
    expect(valid(merged)).toBe(true);
  });

  it("ignores ## inside fenced code and the sample skills' frame headings", () => {
    const current = `${renderSkillMd(full)}\n## Không làm\n\n- cũ\n\n## Mẫu\n\n\`\`\`\n## Các bước\n\`\`\`\n`;
    const merged = mergeManualEdit(current, renderSkillMd(full));
    expect(merged).not.toContain('## Không làm');
    expect(merged).toContain('## Mẫu\n\n```\n## Các bước\n```');
  });

  it('no extra sections: the rewrite as is', () => {
    const rewritten = renderSkillMd(full);
    expect(mergeManualEdit(renderSkillMd(skeletonDraft('x')), rewritten)).toBe(rewritten);
  });
});

describe('findMissingMarkers (D10)', () => {
  it('names the nearest ## heading, top of file otherwise, after NFC', () => {
    const decomposed = '[CẦN BỔ SUNG: a]'.normalize('NFD');
    const text = `---\nname: a\ndescription: ${decomposed}\n---\n## Các bước\n${decomposed} và ${decomposed}\n`;
    expect(findMissingMarkers(text)).toEqual({ count: 3, sections: ['Đầu file', 'Các bước'] });
  });

  it('the 10 sample skills have no marker', () => {
    const templates = skillTemplates();
    expect(templates).toHaveLength(10);
    for (const template of templates) {
      for (const file of template.files) {
        expect(findMissingMarkers(new TextDecoder().decode(file.bytes)).count, file.path).toBe(0);
      }
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  findMarker,
  markersBySection,
  TOP_OF_FILE,
} from '../../../apps/web/src/lib/skill-markers.ts';
import { findMissingMarkers, MISSING_MARKER } from './builder.ts';

/**
 * The web screen points at `[CẦN BỔ SUNG` with its own copy of the rule (change
 * add-skill-builder-ui D7, task 3.3): both must agree on the count and on the sections.
 */

const frame = (parts: Record<string, string>) =>
  [
    '---',
    `name: mau-thu`,
    `description: ${parts.top ?? 'Mẫu thử.'}`,
    '---',
    '# Mẫu thử',
    '## Khi nào dùng',
    parts.when ?? 'Khi cần.',
    '## Cần có',
    parts.needs ?? '- Bảng giá.',
    '## Các bước',
    parts.steps ?? '1. Làm.',
    '## Không được làm',
    parts.mustNot ?? '- Không gửi.',
    '## Kết quả trả về',
    parts.output ?? 'Tin nháp.',
  ].join('\n');

const marker = (question: string) => `[CẦN BỔ SUNG: ${question}]`;

const SAMPLES: readonly string[] = [
  frame({}),
  frame({ top: marker('mô tả') }),
  frame({ when: marker('khi nào?') }),
  frame({ needs: `- Bảng giá.\n- ${marker('file gì?')}` }),
  frame({ steps: `1. Đọc.\n2. ${marker('bước 2?')} ${marker('bước 2b?')}` }),
  frame({ mustNot: marker('việc cấm?'), output: marker('trả gì?') }),
  frame({ steps: `1. Đọc.\n### Chi tiết\n${marker('chi tiết?')}` }),
  `${frame({ output: 'Tin nháp.' })}\n## Ghi chú thêm\n${marker('ghi chú?')}`,
  frame({ steps: marker('các bước?').normalize('NFD') }).normalize('NFD'),
  frame({ top: marker('mô tả'), when: marker('a'), needs: marker('b'), steps: marker('c') })
    .split('\n')
    .join('\r\n'),
];

describe('web findMarker / markersBySection agree with findMissingMarkers (task 3.3)', () => {
  it.each(SAMPLES.map((sample, index) => [index, sample] as const))(
    'sample %i: same count and sections, and every section has a findable marker',
    (_index, sample) => {
      const api = findMissingMarkers(sample);
      const web = markersBySection(sample);
      expect([...web.values()].reduce((sum, n) => sum + n, 0)).toBe(api.count);
      expect([...web.keys()]).toEqual(api.sections);
      for (const section of api.sections) {
        const range = findMarker(sample, section);
        expect(range, section).not.toBeNull();
        const [start] = range ?? [0];
        expect(sample.normalize('NFC').slice(start).startsWith(MISSING_MARKER)).toBe(true);
      }
    },
  );

  it('uses the same name for the part before the first heading', () => {
    expect(findMissingMarkers(SAMPLES[1] ?? '').sections).toEqual([TOP_OF_FILE]);
  });
});

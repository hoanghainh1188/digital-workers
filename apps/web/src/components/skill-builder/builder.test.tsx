import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t, tf } from '@/i18n/t';
import {
  assistantErrorText,
  type SessionView,
  type TestData,
  type TranscriptEntry,
  type TrialResult,
} from '@/lib/skill-builder';
import { Conversation, replyRounds } from './conversation.tsx';
import { CostBox } from './cost-box.tsx';
import { DraftChecks } from './draft-checks.tsx';
import { markedParts } from './skill-md-view.tsx';
import { pickFiles } from './start-form.tsx';
import { StepsStrip } from './steps-strip.tsx';
import { TestPane, type TestPaneActions, TrialView } from './test-pane.tsx';

/** Builder components (change add-skill-builder-ui half 1): pure parts and static markup. */

/** Text as React escapes it in markup. */
const html = (text: string) => text.replaceAll('"', '&quot;');

function render(node: ReactElement): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const FULL_DRAFT = [
  '---',
  'name: xac-nhan-don',
  'description: Soạn tin xác nhận đơn.',
  '---',
  '# Xác nhận đơn',
  '## Khi nào dùng',
  '- Đại lý nhắn đặt hàng.',
  '## Cần có',
  '- Tồn kho.',
  '## Các bước',
  '1. Đọc đơn.',
  '## Không được làm',
  '- Không tự gửi.',
  '## Kết quả trả về',
  '- Tin nháp.',
].join('\n');

const SKILL_MD = [
  '---',
  'name: xac-nhan-don',
  'description: Soạn tin xác nhận đơn.',
  '---',
  '# Xác nhận đơn',
  '## Khi nào dùng',
  '- Đại lý nhắn đặt hàng.',
  '## Các bước',
  '[CẦN BỔ SUNG: Các bước làm cụ thể là gì?]',
].join('\n');

const entry = (over: Partial<TranscriptEntry>): TranscriptEntry => ({
  role: 'assistant',
  kind: 'reply',
  text: '',
  at: '2026-12-10T02:00:00.000Z',
  ...over,
});

function view(over: Partial<SessionView> = {}): SessionView {
  return {
    id: 's1',
    mode: 'create',
    skillId: null,
    skillMd: SKILL_MD,
    revision: 2,
    started: true,
    busy: false,
    questionRound: 1,
    writeNow: false,
    transcript: [
      entry({ role: 'user', kind: 'story', text: 'Khi đại lý nhắn đặt hàng…' }),
      entry({ text: 'Mình hiểu là: nhận đơn → kiểm tồn kho.\n1. Chiết khấu theo gì?' }),
    ],
    assistant: { questions: ['Chiết khấu theo gì?'] },
    testData: [],
    trials: {},
    files: [],
    checks: {
      ok: true,
      checks: [],
      name: { name: 'xac-nhan-don', taken: false, takenTitle: null, suggestion: null },
      missing: { count: 1, sections: ['Các bước'] },
      fileCount: 0,
      totalBytes: 200,
      suggestedRisk: 'medium',
    },
    base: null,
    diff: null,
    expiresAt: '2026-12-10T04:00:00.000Z',
    cost: { spentVnd: 3_910, maxVnd: 20_000, trialCount: 0, maxTrials: 10, todayLeftVnd: 96_090 },
    ...over,
  };
}

const file = (name: string) => new File(['x'], name);

describe('pickFiles: the start form file list', () => {
  it('keeps allowed files, refuses others, replaces a file of the same name', () => {
    const first = pickFiles([], [file('bang-gia.xlsx'), file('virus.exe')]);
    expect(first.files.map((f) => f.name)).toEqual(['bang-gia.xlsx']);
    expect(first.refused).toEqual(['virus.exe']);
    const again = pickFiles(first.files, [file('bang-gia.xlsx'), file('mau.docx')]);
    expect(again.files.map((f) => f.name)).toEqual(['bang-gia.xlsx', 'mau.docx']);
    expect(again.tooMany).toBe(false);
  });

  it('stops at 10 files and says so', () => {
    const many = Array.from({ length: 12 }, (_, i) => file(`f${i}.txt`));
    const picked = pickFiles([], many);
    expect(picked.files).toHaveLength(10);
    expect(picked.tooMany).toBe(true);
  });
});

describe('replyRounds: question round of each reply', () => {
  it('numbers replies up to the session round and skips the rest', () => {
    const transcript = [
      entry({ role: 'user', kind: 'story' }),
      entry({}),
      entry({ role: 'user', kind: 'answer' }),
      entry({}),
      entry({ kind: 'error' }),
      entry({}),
    ];
    expect([...replyRounds(transcript, 2)]).toEqual([
      [1, 1],
      [3, 2],
    ]);
  });
});

describe('markedParts: [CẦN BỔ SUNG] marked by section', () => {
  it('cuts the marker up to its ] and keeps the rest as text', () => {
    const parts = markedParts(SKILL_MD);
    const marks = parts.filter((part) => part.marker);
    expect(marks).toEqual([
      { text: '[CẦN BỔ SUNG: Các bước làm cụ thể là gì?]', marker: true, section: 'Các bước' },
    ]);
    expect(parts.map((part) => part.text).join('')).toBe(SKILL_MD);
  });

  it('a draft without markers is one plain part per section', () => {
    expect(markedParts('# A\n## Khi nào dùng\n- x').every((part) => !part.marker)).toBe(true);
  });
});

describe('static markup', () => {
  it('steps strip marks the current step and the question round', () => {
    const markup = render(<StepsStrip current={1} round={2} />);
    expect(markup).toContain('aria-current="step"');
    expect(markup).toContain(t('builder.step.story'));
  });

  it('cost box: spend against the cap and the note by role', () => {
    const cost = view().cost;
    expect(render(<CostBox cost={cost} manager />)).toContain(html(t('builder.cost.noteManager')));
    expect(render(<CostBox cost={cost} manager={false} />)).toContain(t('builder.cost.noteMember'));
  });

  it('conversation: the reply with its round, and the answer box', () => {
    const markup = render(
      <Conversation
        view={view()}
        capped={false}
        readOnly={false}
        sending={false}
        onSend={async () => true}
        onWriteNow={() => undefined}
        subtitle={t('builder.chat.sub')}
      />,
    );
    expect(markup).toContain('1. Chiết khấu theo gì?');
    expect(markup).toContain(tf('builder.chat.round', { n: 1, max: 3 }));
    expect(markup).toContain(t('builder.chat.input'));
    expect(markup).toContain(t('builder.chat.writeNow'));
  });

  it('conversation: no "Viết luôn" after write-now or round 3; the last turn\'s error', () => {
    const conversation = (over: Partial<SessionView>) =>
      render(
        <Conversation
          view={view(over)}
          capped={false}
          readOnly={false}
          sending={false}
          onSend={async () => true}
          onWriteNow={() => undefined}
          subtitle=""
        />,
      );
    expect(conversation({ writeNow: true })).not.toContain(t('builder.chat.writeNow'));
    expect(conversation({ questionRound: 3 })).not.toContain(t('builder.chat.writeNow'));
    expect(conversation({ assistant: { error: 'reply_error' } })).toContain(
      html(assistantErrorText('reply_error')),
    );
    expect(conversation({ busy: true })).toContain(t('builder.chat.working'));
  });

  it('checks: a taken name offers the suggestion as the new name', () => {
    const taken = view({
      checks: {
        ...view().checks,
        name: {
          name: 'xac-nhan-don',
          taken: true,
          takenTitle: 'Xác nhận đơn',
          suggestion: 'xac-nhan-don-2',
        },
      },
    });
    const markup = render(
      <DraftChecks view={taken} disabled={false} onRename={async () => undefined} />,
    );
    expect(markup).toContain('value="xac-nhan-don-2"');
  });
});

const set = (over: Partial<TestData> = {}): TestData => ({
  id: 'd1',
  label: 'Đại lý Hồng Phát · hạng Vàng',
  input: 'Em đặt 40 bình hoa men lam BH-12.',
  toolData: 'Tồn kho giả: BH-12 còn 25',
  author: 'assistant',
  ...over,
});

const trial = (over: Partial<TrialResult> = {}): TrialResult => ({
  steps: [
    { tool: 'load_skill', simulated: false, ms: 400 },
    { tool: 'sheets_read_range', simulated: true, ms: 2_600 },
  ],
  answer: 'Dạ, BH-12 còn 25 bình.\n<b>Giao Cầu Giấy</b>',
  stopReason: 'answer',
  chargeVnd: 1_260,
  notes: [],
  at: '2026-12-10T02:00:00.000Z',
  ...over,
});

const noActions: TestPaneActions = {
  onAdd: async () => null,
  onUpdate: async () => null,
  onRemove: async () => undefined,
  onGenerate: async () => undefined,
  onTrial: async () => undefined,
  onNotRight: () => undefined,
};

describe('chạy thử (half 2)', () => {
  it('trial: steps with tool labels and "giả lập", plain-text answer, stop, summary', () => {
    const markup = render(
      <TrialView result={trial()} readOnly={false} onNotRight={() => undefined} />,
    );
    expect(markup).toContain(t('builder.tool.load_skill'));
    expect(markup).toContain(t('builder.tool.sheets_read_range'));
    expect(markup.match(new RegExp(t('builder.trial.simulated'), 'g'))).toHaveLength(1);
    expect(markup).toContain('&lt;b&gt;Giao Cầu Giấy&lt;/b&gt;');
    expect(markup).not.toContain('<b>Giao');
    expect(markup).toContain(t('builder.stop.answer'));
    expect(markup).toContain(
      tf('builder.test.summary', { steps: 2, seconds: 3, amount: '1.260đ' }),
    );
    expect(markup).toContain(t('builder.test.ask'));
  });

  it('"Chưa đúng" is hidden while capped: the answer box is off', () => {
    const shown = render(
      <TrialView result={trial()} readOnly={false} onNotRight={() => undefined} />,
    );
    expect(shown).toContain(t('builder.test.wrong'));
    const capped = render(
      <TrialView result={trial()} readOnly={false} canAsk={false} onNotRight={() => undefined} />,
    );
    expect(capped).not.toContain(t('builder.test.wrong'));
    expect(capped).toContain(t('builder.test.right'));
  });

  it('every stop reason of the runner and the scripts note have a sentence', () => {
    for (const reason of [
      'answer',
      'max_steps',
      'max_seconds',
      'max_charge',
      'session_cap',
      'daily_cap',
      'credit_exhausted',
      'script_timeout',
      'error',
    ]) {
      const markup = render(
        <TrialView result={trial({ stopReason: reason })} readOnly onNotRight={() => undefined} />,
      );
      expect(markup).toContain(html(t(`builder.stop.${reason}` as Parameters<typeof t>[0])));
    }
    const notes = render(
      <TrialView
        result={trial({ notes: ['scripts_not_run'] })}
        readOnly
        onNotRight={() => undefined}
      />,
    );
    expect(notes).toContain(t('builder.note.scripts_not_run'));
  });

  it('test pane: sets as a radiogroup with GIẢ and source, run button, trials left', () => {
    const markup = render(
      <TestPane
        view={view({ skillMd: FULL_DRAFT, testData: [set(), set({ id: 'd2', author: 'user' })] })}
        readOnly={false}
        actions={noActions}
      />,
    );
    expect(markup).toContain('role="radiogroup"');
    expect(markup).toContain(t('builder.test.fake'));
    expect(markup).toContain(t('builder.test.byAssistant'));
    expect(markup).toContain(t('builder.test.byUser'));
    expect(markup).toContain(t('builder.test.run'));
    expect(markup).toContain(tf('builder.test.trialsLeft', { n: 10 }));
    expect(markup).toContain(t('builder.test.noResult'));
  });

  it('test pane: no sets → generate and write your own; no trials left → said', () => {
    const empty = render(
      <TestPane view={view({ skillMd: FULL_DRAFT })} readOnly={false} actions={noActions} />,
    );
    expect(empty).toContain(t('builder.test.generate'));
    expect(empty).toContain(t('builder.test.writeOwn'));
    const spent = render(
      <TestPane
        view={view({
          skillMd: FULL_DRAFT,
          testData: [set()],
          cost: { ...view().cost, trialCount: 10 },
        })}
        readOnly={false}
        actions={noActions}
      />,
    );
    expect(spent).toContain(t('builder.test.noTrials'));
  });
});

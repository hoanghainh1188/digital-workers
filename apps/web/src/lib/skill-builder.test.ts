import { describe, expect, it } from 'vitest';
import { t } from '../i18n/t.ts';
import { ApiError } from './api.ts';
import {
  assistantErrorText,
  builderErrorText,
  canRunTrial,
  canWriteNow,
  capped,
  capReason,
  commandFailure,
  costText,
  draftHeader,
  endReason,
  expiryWarningDue,
  findMarker,
  frameSections,
  hasFullFrame,
  markersBySection,
  type SessionView,
  screenOf,
  sessionFilePath,
  stepIndex,
  toolLabel,
  withName,
} from './skill-builder.ts';

/** Change add-skill-builder-ui task 1.2. */

const FULL = [
  '---',
  'name: xac-nhan-don-dai-ly',
  'description: Soạn tin xác nhận đơn cho đại lý.',
  '---',
  '# Xác nhận đơn hàng đại lý',
  '',
  '## Khi nào dùng',
  'Đại lý nhắn đặt hàng.',
  '',
  '## Cần có',
  '- Bảng giá: references/bang-gia-2026.xlsx',
  '',
  '## Các bước',
  '1. Đọc đơn.',
  '2. Kiểm tồn kho.',
  '',
  '## Không được làm',
  '- Không tự gửi tin cho đại lý.',
  '',
  '## Kết quả trả về',
  'Bản nháp tin nhắn xác nhận.',
  '',
].join('\n');

function view(over: Partial<SessionView> = {}): SessionView {
  return {
    id: 's1',
    mode: 'create',
    skillId: null,
    skillMd: FULL,
    revision: 3,
    started: true,
    busy: false,
    questionRound: 2,
    writeNow: false,
    transcript: [],
    assistant: {},
    testData: [],
    trials: {},
    files: [],
    checks: {
      ok: true,
      checks: [],
      name: { name: 'xac-nhan-don-dai-ly', taken: false, takenTitle: null, suggestion: null },
      missing: { count: 0, sections: [] },
      fileCount: 0,
      totalBytes: 100,
      suggestedRisk: 'medium',
    },
    base: null,
    diff: null,
    expiresAt: '2026-12-10T04:00:00.000Z',
    cost: { spentVnd: 3_910, maxVnd: 20_000, trialCount: 0, maxTrials: 10, todayLeftVnd: 96_090 },
    ...over,
  };
}

const at = { saved: false, ended: false, tab: 'draft' as const };

describe('screenOf: the drawn screens from a session', () => {
  it('no session → Bắt đầu; not started or questions open → Hỏi lại', () => {
    expect(screenOf({ ...at, view: null })).toBe('start');
    expect(screenOf({ ...at, view: view({ started: false }) })).toBe('asking');
    expect(
      screenOf({ ...at, view: view({ assistant: { questions: ['Chiết khấu theo gì?'] } }) }),
    ).toBe('asking');
  });

  it('draft, test tab, name taken, capped, saved, ended', () => {
    expect(screenOf({ ...at, view: view() })).toBe('draft');
    expect(screenOf({ ...at, tab: 'test', view: view() })).toBe('test');
    const taken = view();
    const invalid = {
      ...taken,
      checks: {
        ...taken.checks,
        name: { ...taken.checks.name, taken: true, takenTitle: 'Xác nhận đơn', suggestion: 'x-2' },
      },
    };
    expect(screenOf({ ...at, view: invalid })).toBe('invalid');
    expect(screenOf({ ...at, view: view({ cost: { ...view().cost, spentVnd: 20_000 } }) })).toBe(
      'limit',
    );
    expect(screenOf({ ...at, saved: true, view: view() })).toBe('saved');
    expect(screenOf({ ...at, ended: true, view: view() })).toBe('ended');
  });

  it('write-now ends the questions even with questions left over', () => {
    const state = view({ writeNow: true, assistant: { questions: ['?'] } });
    expect(screenOf({ ...at, view: state })).toBe('draft');
    expect(canWriteNow(state)).toBe(false);
  });

  it('"Viết luôn" only with questions open and rounds left', () => {
    expect(canWriteNow(view({ questionRound: 1, assistant: { questions: ['?'] } }))).toBe(true);
    expect(canWriteNow(view({ questionRound: 3, assistant: { questions: ['?'] } }))).toBe(false);
    expect(canWriteNow(view({ questionRound: 1, assistant: {} }))).toBe(false);
  });

  it('step strip index follows the screen', () => {
    expect(stepIndex('start')).toBe(0);
    expect(stepIndex('asking')).toBe(1);
    expect(stepIndex('draft')).toBe(2);
    expect(stepIndex('invalid')).toBe(2);
    expect(stepIndex('test')).toBe(3);
    expect(stepIndex('saved')).toBe(5);
  });
});

describe('capped (D6)', () => {
  it.each([
    ['session_cap', 'builder.error.session_cap'],
    ['daily_cap', 'builder.error.daily_cap'],
    ['credit_exhausted', 'builder.error.credit_exhausted'],
  ] as const)('assistant error %s caps the session', (code, key) => {
    const state = view({ assistant: { error: code } });
    expect(capped(state)).toBe(true);
    expect(capReason(state)).toBe(key);
  });

  it('spent ≥ max or nothing left today caps; reply_error does not', () => {
    expect(capped(view({ cost: { ...view().cost, spentVnd: 20_000 } }))).toBe(true);
    expect(capReason(view({ cost: { ...view().cost, todayLeftVnd: 0 } }))).toBe(
      'builder.error.daily_cap',
    );
    expect(capped(view({ assistant: { error: 'reply_error' } }))).toBe(false);
    expect(capReason(view())).toBeNull();
  });

  it('all trials used only turns trials off', () => {
    const state = view({ cost: { ...view().cost, trialCount: 10 } });
    expect(capped(state)).toBe(false);
    expect(screenOf({ ...at, view: state })).toBe('draft');
    expect(canRunTrial(state)).toBe(false);
    expect(canRunTrial(view())).toBe(true);
    expect(canRunTrial(view({ busy: true }))).toBe(false);
  });

  it('cost lines', () => {
    const text = costText({ ...view().cost, spentVnd: 6_420, trialCount: 1 });
    expect(text.spent).toBe('6.420đ / 20.000đ');
    expect(text.trials).toBe('chạy thử 1 / 10 lần');
    expect(text.today).toBe('Còn lại hôm nay 96.090đ');
  });
});

describe('frame and markers (D7, D9)', () => {
  const withMarker = FULL.replace(
    '2. Kiểm tồn kho.',
    '2. [CẦN BỔ SUNG: hết một phần hàng thì làm gì?]',
  );

  it('a full draft has all 5 sections', () => {
    expect(hasFullFrame(FULL)).toBe(true);
    expect(frameSections(FULL).every((section) => section.present && section.missing === 0)).toBe(
      true,
    );
  });

  it('a section with only a marker is not present; a missing heading is not present', () => {
    const onlyMarker = FULL.replace('Đại lý nhắn đặt hàng.', '[CẦN BỔ SUNG: khi nào dùng?]');
    expect(hasFullFrame(onlyMarker)).toBe(false);
    expect(hasFullFrame(FULL.replace('## Cần có', '## Ghi chú'))).toBe(false);
  });

  it('counts markers per section and "Các bước · thiếu 1 chỗ"', () => {
    const steps = frameSections(withMarker).find((section) => section.name === 'Các bước');
    expect(steps).toEqual({ name: 'Các bước', present: true, missing: 1 });
    expect(markersBySection(withMarker).get('Các bước')).toBe(1);
  });

  it('findMarker picks the first marker of "Các bước" when "Cần có" has one too', () => {
    const both = withMarker.replace(
      '- Bảng giá: references/bang-gia-2026.xlsx',
      '- [CẦN BỔ SUNG: cần file gì?]',
    );
    const range = findMarker(both, 'Các bước');
    expect(range).not.toBeNull();
    const [start, end] = range ?? [0, 0];
    expect(both.normalize('NFC').slice(start, end)).toBe(
      '[CẦN BỔ SUNG: hết một phần hàng thì làm gì?]',
    );
    expect(findMarker(both, 'Kết quả trả về')).toBeNull();
  });

  it('"Đầu file" is the part before the first ## heading, NFD input is normalised', () => {
    const top = FULL.replace('description: Soạn tin', 'description: [CẦN BỔ SUNG: mô tả] Soạn tin');
    const range = findMarker(top.normalize('NFD'), 'Đầu file');
    expect(range).not.toBeNull();
    const [start, end] = range ?? [0, 0];
    expect(top.normalize('NFC').slice(start, end)).toBe('[CẦN BỔ SUNG: mô tả]');
  });

  it('header and rename', () => {
    expect(draftHeader(FULL)).toEqual({
      title: 'Xác nhận đơn hàng đại lý',
      name: 'xac-nhan-don-dai-ly',
    });
    expect(draftHeader(withName(FULL, 'xac-nhan-don-dai-ly-2')).name).toBe('xac-nhan-don-dai-ly-2');
  });
});

describe('labels and errors', () => {
  it('known tools have a label, unknown tools show their name', () => {
    expect(toolLabel('sheets_read_range')).toBe(t('builder.tool.sheets_read_range'));
    expect(toolLabel('crm_lookup')).toBe('crm_lookup');
  });

  it('api error codes fill in their details; unknown codes fall back', () => {
    expect(builderErrorText(new ApiError(409, 'DAILY_CAP', { maxVndPerDay: 100_000 }))).toBe(
      'Hôm nay bạn đã dùng hết 100.000đ cho trình tạo kỹ năng.',
    );
    expect(builderErrorText(new ApiError(422, 'TEST_DATA_LIMIT', { max: 5 }))).toBe(
      'Tối đa 5 bộ dữ liệu giả.',
    );
    expect(builderErrorText(new ApiError(400, 'NO_SUCH_CODE'))).toBe(t('app.error.generic'));
    expect(builderErrorText(new TypeError('fetch'))).toBe(t('app.error.network'));
  });

  it('assistant error codes', () => {
    expect(assistantErrorText('reply_error')).toBe(
      'Trợ lý trả lời chưa đúng mẫu, bản nháp giữ nguyên. Gửi lại nhé.',
    );
    expect(assistantErrorText('weird')).toBe(t('builder.error.unknown'));
  });
});

describe('ending and expiry (D5)', () => {
  const expiresAt = '2026-12-10T04:00:00.000Z';
  const ms = (iso: string) => Date.parse(iso);

  it('404 past expiresAt is "expired", before it "elsewhere"', () => {
    expect(endReason(expiresAt, ms('2026-12-10T04:00:01Z'))).toBe('expired');
    expect(endReason(expiresAt, ms('2026-12-10T03:00:00Z'))).toBe('elsewhere');
    expect(endReason(null, ms('2026-12-10T05:00:00Z'))).toBe('elsewhere');
  });

  it('reminder from 15 minutes before', () => {
    expect(expiryWarningDue(expiresAt, ms('2026-12-10T03:44:59Z'))).toBe(false);
    expect(expiryWarningDue(expiresAt, ms('2026-12-10T03:45:00Z'))).toBe(true);
    expect(expiryWarningDue(expiresAt, ms('2026-12-10T04:00:00Z'))).toBe(false);
  });
});

describe('start files', () => {
  it('accepts zip-import types under references/, refuses others', () => {
    expect(sessionFilePath('bang-gia-2026.xlsx')).toBe('references/bang-gia-2026.xlsx');
    expect(sessionFilePath('Quy-dinh.PDF')).toBe('references/Quy-dinh.PDF');
    expect(sessionFilePath('setup.exe')).toBeNull();
    expect(sessionFilePath('tinh.py')).toBeNull();
    expect(sessionFilePath('README')).toBeNull();
  });
});

describe('commandFailure: what a failed command does (review of PR #125)', () => {
  it('409 SKILL_CHANGED keeps the session and says why', () => {
    expect(commandFailure(new ApiError(409, 'SKILL_CHANGED'))).toEqual({
      kind: 'notice',
      text: 'Kỹ năng đã có bản mới hơn, mở lại để sửa trên bản mới.',
    });
  });

  it('404 ends the session; a cap the page shows is silent; credit is said', () => {
    expect(commandFailure(new ApiError(404, 'NOT_FOUND'))).toEqual({ kind: 'ended' });
    expect(commandFailure(new ApiError(409, 'SESSION_CAP', { maxVnd: 20_000 }))).toEqual({
      kind: 'silent',
    });
    expect(commandFailure(new ApiError(409, 'DAILY_CAP'))).toEqual({ kind: 'silent' });
    expect(commandFailure(new ApiError(402, 'CREDIT_EXHAUSTED'))).toEqual({
      kind: 'notice',
      text: 'Công ty đã hết credit.',
    });
  });
});

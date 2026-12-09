import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  pickFakeFile,
  type ScriptFileBody,
  type ScriptSection,
  type TrialFile,
  type TrialRun,
  trialErrorKey,
} from '@/lib/review-scripts';
import type { ReviewDetail } from '@/lib/reviews';
import { partsOf } from './detail.tsx';
import { ScriptBody } from './script-viewer.tsx';
import { TrialPart } from './trial-panel.tsx';

function render(node: ReactElement): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

function section(over: Partial<ScriptSection> = {}): ScriptSection {
  return {
    required: true,
    files: [{ path: 'scripts/tao_phieu.py', lines: 3, size: 80, viewedByMe: false }],
    trialRuns: [],
    trialFiles: [{ filename: 'don-hang.csv', size: 120 }],
    trialsLeft: 10,
    trialAvailable: true,
    ...over,
  };
}

function detailWith(script: ScriptSection | null): ReviewDetail {
  return { script } as unknown as ReviewDetail;
}

const run: TrialRun = {
  id: 'run-1',
  script: 'scripts/tao_phieu.py',
  status: 'failed',
  errorCode: null,
  startedBy: { id: 'm1', name: 'Lan' },
  startedAt: '2026-12-09T03:00:00.000Z',
  endedAt: '2026-12-09T03:00:01.000Z',
  durationMs: 1000,
  chargeMicroVnd: '0',
  logTail: '<script>alert(1)</script>',
  countsNow: true,
  outputs: [],
};

describe('review parts (2.2)', () => {
  it('keeps the old layout for a review with no scripts', () => {
    expect(partsOf(detailWith(null))).toEqual([]);
  });

  it('shows four parts while scripts still need a trial', () => {
    expect(partsOf(detailWith(section()))).toEqual(['findings', 'script', 'trial', 'log']);
  });

  it('drops "Chạy thử" when the scripts were reviewed before', () => {
    expect(partsOf(detailWith(section({ required: false })))).toEqual([
      'findings',
      'script',
      'log',
    ]);
  });
});

describe('script body (2.3)', () => {
  const body: ScriptFileBody = {
    path: 'scripts/in.py',
    content: 'print("<b>x</b>")\n',
    lines: 1,
    flags: [],
    diff: null,
    viewedByMe: true,
  };

  it('shows script text verbatim, never as markup', () => {
    const html = render(<ScriptBody body={body} />);
    expect(html).toContain('print(&quot;&lt;b&gt;x&lt;/b&gt;&quot;)');
    expect(html).not.toContain('<b>x</b>');
  });
});

describe('trial panel (2.4)', () => {
  it('shows the view-only sentence and no run button to other roles', () => {
    const html = render(
      <TrialPart reviewId="r1" scanRevision={1} script={section()} canDecide={false} pending />,
    );
    expect(html).toContain(t('reviews.trial.viewOnly'));
    expect(html).not.toContain(t('reviews.trial.start'));
    expect(html).toContain('don-hang.csv');
  });

  it('gives Owner / Admin of a decided review neither buttons nor the view-only sentence', () => {
    const html = render(
      <TrialPart
        reviewId="r1"
        scanRevision={1}
        script={section({ trialRuns: [{ ...run, status: 'succeeded' }] })}
        canDecide
        pending={false}
      />,
    );
    expect(html).not.toContain(t('reviews.trial.viewOnly'));
    expect(html).not.toContain(t('reviews.trial.again'));
    expect(html).not.toContain('type="file"');
    expect(html).toContain('don-hang.csv');
  });

  it('blocks the run button when the sandbox is unavailable', () => {
    const html = render(
      <TrialPart
        reviewId="r1"
        scanRevision={1}
        script={section({ trialAvailable: false })}
        canDecide
        pending
      />,
    );
    expect(html).toContain(t('reviews.trial.blocked.unavailable'));
  });

  it('shows the run log as text', () => {
    const html = render(
      <TrialPart
        reviewId="r1"
        scanRevision={1}
        script={section({ trialRuns: [run] })}
        canDecide
        pending
      />,
    );
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)');
  });
});

describe('fake file pick (2.4)', () => {
  const five: TrialFile[] = ['a', 'b', 'c', 'd', 'e'].map((n) => ({
    filename: `${n}.csv`,
    size: 1,
  }));

  it.each([
    ['a .py file', [], { name: 'them.py', size: 10 }, 'python'],
    ['a sixth file', five, { name: 'f.csv', size: 10 }, 'tooMany'],
    ['over 10 MB in all', [], { name: 'lon.csv', size: 10 * 1024 * 1024 + 1 }, 'tooLarge'],
  ] as const)('refuses %s without calling the API', (_, existing, file, problem) => {
    const upload = vi.fn();
    expect(pickFakeFile(existing, file, upload)).toBe(problem);
    expect(upload).not.toHaveBeenCalled();
  });

  it('uploads a file the web cannot judge and leaves the type to the API', () => {
    const upload = vi.fn();
    const file = { name: 'don-hang-gia.xlsx', size: 2048 };
    expect(pickFakeFile([], file, upload)).toBeNull();
    expect(upload).toHaveBeenCalledWith(file);
  });

  it('turns 422 bad_trial_file into the "type not accepted" sentence', () => {
    const error = new ApiError(422, 'bad_trial_file');
    expect(t(trialErrorKey(error))).toBe(t('reviews.trial.error.bad_trial_file'));
  });
});

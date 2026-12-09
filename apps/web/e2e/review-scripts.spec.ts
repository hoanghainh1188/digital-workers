import AxeBuilder from '@axe-core/playwright';
import { REVIEW_API_TEXTS } from '@dw/core/review';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-skill-scripts-ui half 1 end to end (tasks 3.2–3.7): a review of a skill version
 * with scripts — reading each script, a fake file, a trial run that the page follows on its
 * own, stopping a run, a rescan in between, read-only roles, another company, widths and axe.
 * The sandbox is the e2e server's fake one: `tao_phieu.py` ends after about 1 second with
 * `phieu-DH-1042.pdf`; `cham.py` runs until it is stopped.
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const API = 'http://127.0.0.1:4310';
const EMAILS = `${API}/__e2e/emails`;
const WIDTHS = [320, 768, 1024, 1440] as const;
const OUTPUT = 'phieu-DH-1042.pdf';
const SCRIPTS = {
  'scripts/tao_phieu.py': 'import csv\nprint("Tạo phiếu cho đơn hàng")\n',
  'scripts/cham.py': 'import time\nwhile True:\n    time.sleep(1)\n',
};
const skillMd = (name: string) =>
  `---\nname: ${name}\ndescription: Tạo phiếu giao hàng từ đơn.\n---\n# Phiếu giao\n\nChạy scripts/tao_phieu.py với file đơn hàng.\n`;

const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function linkTo(page: Page, to: string, pattern: RegExp): Promise<URL> {
  let found = '';
  await expect
    .poll(async () => {
      const res = await page.request.get(`${EMAILS}?to=${encodeURIComponent(to)}`);
      const emails = (await res.json()) as Array<{ text: string }>;
      const text = [...emails].reverse().find((email) => pattern.test(email.text))?.text ?? '';
      found = text.match(/https?:\/\/\S+/g)?.find((url) => pattern.test(url)) ?? '';
      return found !== '';
    })
    .toBe(true);
  return new URL(found);
}

async function apiCall<T>(page: Page, method: 'GET' | 'POST', path: string, data?: unknown) {
  const res = await page.request.fetch(path, {
    method,
    headers: { origin: ORIGIN },
    ...(data === undefined ? {} : { data }),
  });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(400);
  return (await res.json()) as T;
}

async function ownerCompany(page: Page, companyName: string): Promise<string> {
  const email = uniqueEmail('owner');
  await page.goto('/signup');
  await page.getByLabel(vi['signup.companyName']).fill(companyName);
  await page.getByLabel(vi['signup.name']).fill('Trần Minh Đức');
  await page.getByLabel(vi['signup.email']).fill(email);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox', { name: vi['signup.terms'] }).check();
  await page.getByRole('button', { name: vi['signup.submit'] }).click();
  await expect(page).toHaveURL('/');
  const verify = await linkTo(page, email, /verify-email/);
  await page.goto(verify.pathname + verify.search);
  await expect(page.getByText(vi['verify.success'])).toBeVisible();
  const { id } = await apiCall<{ id: string }>(page, 'POST', '/api/departments', {
    name: vi['departments.suggest.sales'],
  });
  return id;
}

async function join(
  owner: Page,
  browser: Browser,
  role: 'admin' | 'manager' | 'member',
  departmentId: string | null,
  name: string,
) {
  const email = uniqueEmail(role);
  await apiCall(owner, 'POST', '/api/invitations', { emails: [email], role, departmentId });
  const invite = await linkTo(owner, email, /\/invite#token=/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(invite.pathname + invite.hash);
  await page.getByLabel(vi['signup.name']).fill(name);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: vi['invite.submit'] }).click();
  await expect(page).toHaveURL('/');
  return { page, close: () => context.close() };
}

/** A skill version with two scripts sent by `member`, waiting for review; its review id. */
async function scriptReview(member: Page, name = 'tao-phieu-giao'): Promise<string> {
  const { id } = await apiCall<{ id: string }>(member, 'POST', '/api/skills', {
    skillMd: skillMd(name),
  });
  for (const [path, content] of Object.entries(SCRIPTS)) {
    const { draftRevision } = await apiCall<{ draftRevision: number }>(
      member,
      'GET',
      `/api/skills/${id}`,
    );
    const put = await member.request.fetch(
      `/api/skills/${id}/draft/files/${path}?revision=${draftRevision}`,
      {
        method: 'PUT',
        headers: { origin: ORIGIN, 'content-type': 'application/octet-stream' },
        data: Buffer.from(content),
      },
    );
    expect(put.ok(), `PUT ${path}: ${put.status()} ${await put.text()}`).toBe(true);
  }
  const { draftRevision } = await apiCall<{ draftRevision: number }>(
    member,
    'GET',
    `/api/skills/${id}`,
  );
  await apiCall(member, 'POST', `/api/skills/${id}/draft/submit`, {
    revision: draftRevision,
    proposedRisk: 'high',
  });
  const list = await apiCall<{ reviews: Array<{ id: string; hasScripts?: boolean }> }>(
    member,
    'GET',
    '/api/reviews?status=pending',
  );
  const review = list.reviews.find((item) => item.hasScripts);
  expect(review, 'review with scripts').toBeDefined();
  return review?.id ?? '';
}

async function expectNoSeriousA11y(page: Page, label: string) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`),
    `axe (${label})`,
  ).toEqual([]);
}

/** Screenshots at the four widths, no horizontal scroll, and axe at the widest (task 3.7). */
async function shoot(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await overflow(page), `${name} @${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: test.info().outputPath(`review-scripts-${name}-${width}.png`),
      fullPage: true,
    });
  }
  await expectNoSeriousA11y(page, name);
}

// The review is the outer article; each trial run card is an article inside it.
const detail = (page: Page) => page.getByRole('article').first();
const button = (scope: Page | Locator, key: keyof typeof vi) =>
  scope.getByRole('button', { name: vi[key], exact: true });
const tab = (
  page: Page,
  key: 'reviews.part.findings' | 'reviews.part.script' | 'reviews.part.trial',
) => detail(page).getByRole('tab', { name: new RegExp(`^${vi[key]}`) });
const fileButton = (page: Page, name: string) =>
  detail(page).getByRole('button', { name: new RegExp(name.replace('.', '\\.')) });

/** The status line of the open (latest) run: "Xong" alone also appears in a condition line. */
const runStatus = (page: Page) => detail(page).locator('.trial-status').first().locator('b');
/** "Chạy thử", or "Chạy thử lại" once a run exists. */
const startButton = (page: Page) =>
  detail(page).getByRole('button', {
    name: new RegExp(`^(${vi['reviews.trial.start']}|${vi['reviews.trial.again']})$`),
  });

async function openScript(page: Page, name: string) {
  await tab(page, 'reviews.part.script').click();
  await fileButton(page, name).click();
  await expect(detail(page).getByRole('region', { name: new RegExp(name) })).toBeVisible();
  await expect(fileButton(page, name)).toContainText(vi['reviews.script.seen']);
}

async function startTrial(page: Page, script: string, fakeFile?: string) {
  await tab(page, 'reviews.part.trial').click();
  if (fakeFile) {
    await detail(page)
      .locator('input[type=file]')
      .setInputFiles({
        name: fakeFile,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        // The API checks the zip signature of an .xlsx, nothing more.
        buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('don hang gia')]),
      });
    await expect(detail(page)).toContainText(fakeFile);
    await expect(detail(page)).toContainText(vi['reviews.trial.fake']);
  }
  await page.getByLabel(vi['reviews.trial.script']).selectOption(`scripts/${script}`);
  await startButton(page).click();
}

async function tickFindingsAndNote(page: Page) {
  await tab(page, 'reviews.part.findings').click();
  const ticks = detail(page).getByRole('checkbox', { name: vi['reviews.finding.read'] });
  for (const box of await ticks.all()) await box.check();
  await page.getByLabel(vi['reviews.decide.note']).fill('Đã đọc script và chạy thử với đơn giả.');
}

test('Admin: mở từng script, chạy thử với file giả, trang tự hiện Xong, duyệt đầy đủ', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const member = await join(page, browser, 'member', departmentId, 'Hoàng Văn Việt');
  const admin = await join(page, browser, 'admin', null, 'Phạm Thu Hà');
  const a = admin.page;
  const reviewId = await scriptReview(member.page);

  await a.goto('/reviews');
  await expect(
    a.getByRole('list', { name: vi['reviews.queue.label'] }).getByText(vi['reviews.tag.script']),
  ).toBeVisible();
  await a.goto(`/reviews/${reviewId}`);
  const full = button(a, 'reviews.decide.full');
  await expect(full).toBeDisabled();
  await expect(detail(a)).toContainText(vi['reviews.decide.checks.script']);

  await openScript(a, 'tao_phieu.py');
  await expect(fileButton(a, 'cham.py')).toContainText(vi['reviews.script.unseen']);
  await expect(detail(a)).toContainText(fill(vi['reviews.decide.check.scriptsTodo'], { n: 1 }));
  await shoot(a, 'script');

  // The run shows as running at once, then the page turns it to Xong on its own.
  await startTrial(a, 'tao_phieu.py', 'don-hang-gia.xlsx');
  await expect(runStatus(a)).toHaveText(vi['reviews.run.status.running']);
  await expect(runStatus(a)).toHaveText(vi['reviews.run.status.succeeded'], { timeout: 15_000 });
  const link = detail(a).getByRole('link', { name: new RegExp(OUTPUT.replace('.', '\\.')) });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute('href')) ?? '';
  expect(href).toMatch(/^\/files\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await shoot(a, 'result');
  await expect(detail(a)).toContainText(vi['reviews.decide.check.trialDone']);

  // One file still unseen: the button stays off until the last file is opened.
  await tickFindingsAndNote(a);
  await expect(detail(a)).toContainText(fill(vi['reviews.decide.check.scriptsTodo'], { n: 1 }));
  await expect(full).toBeDisabled();
  await openScript(a, 'cham.py');
  await expect(detail(a)).toContainText(vi['reviews.decide.check.scriptsDone']);
  await expect(full).toBeEnabled();
  await full.click();
  await expect(detail(a)).toContainText(
    `${vi['reviews.status.approved']} · ${vi['reviews.mode.full']}`,
  );
  await member.close();
  await admin.close();
});

test('Dừng chạy thử: đồng hồ chạy, bấm Dừng → Đã dừng, không có file ra, số lần còn lại giảm', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const member = await join(page, browser, 'member', departmentId, 'Hoàng Văn Việt');
  const reviewId = await scriptReview(member.page);
  await page.goto(`/reviews/${reviewId}`);
  await tab(page, 'reviews.part.trial').click();
  await expect(detail(page)).toContainText(fill(vi['reviews.trial.left'], { n: 10 }));

  await startTrial(page, 'cham.py');
  await expect(runStatus(page)).toHaveText(vi['reviews.run.status.running']);
  await expect(detail(page)).toContainText(/0:0[2-9] \/ 2:00/, { timeout: 10_000 });
  await expect(startButton(page)).toBeDisabled();
  await expect(detail(page)).toContainText(vi['reviews.trial.blocked.running']);
  await shoot(page, 'running');

  await button(detail(page), 'reviews.trial.stop').click();
  await expect(runStatus(page)).toHaveText(vi['reviews.run.status.stopped'], { timeout: 15_000 });
  await expect(detail(page)).toContainText(vi['reviews.trial.outputs.none']);
  await expect(detail(page)).toContainText(fill(vi['reviews.trial.left'], { n: 9 }));
  await member.close();
});

test('Quét lại giữa chừng: file script về chưa xem, lần chạy cũ không tính, nút Duyệt tắt', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const member = await join(page, browser, 'member', departmentId, 'Hoàng Văn Việt');
  const admin = await join(page, browser, 'admin', null, 'Phạm Thu Hà');
  const a = admin.page;
  const reviewId = await scriptReview(member.page);

  await a.goto(`/reviews/${reviewId}`);
  await openScript(a, 'tao_phieu.py');
  await openScript(a, 'cham.py');
  await startTrial(a, 'tao_phieu.py');
  await expect(runStatus(a)).toHaveText(vi['reviews.run.status.succeeded'], { timeout: 15_000 });
  await tickFindingsAndNote(a);
  const full = button(a, 'reviews.decide.full');
  await expect(full).toBeEnabled();

  // The owner rescans through the API while the admin still has a script open on the old page.
  await openScript(a, 'tao_phieu.py');
  await apiCall(page, 'POST', `/api/reviews/${reviewId}/rescan`);
  await full.click();
  await expect(detail(a).getByRole('alert')).toContainText(REVIEW_API_TEXTS.reviewChanged);
  await detail(a).getByRole('button', { name: vi['reviews.decide.reload'] }).click();
  await expect(full).toBeDisabled();
  // The file opened before the rescan closes; nothing marks it viewed for the new scan.
  await expect(detail(a)).toContainText(vi['reviews.script.pick']);
  await expect(fileButton(a, 'tao_phieu.py')).toContainText(vi['reviews.script.unseen']);
  await expect(fileButton(a, 'cham.py')).toContainText(vi['reviews.script.unseen']);
  await tab(a, 'reviews.part.trial').click();
  await expect(detail(a)).toContainText(vi['reviews.trial.stale']);
  await expect(detail(a)).toContainText(vi['reviews.decide.check.trialTodo']);
  await member.close();
  await admin.close();
});

test('vai trò và công ty khác: chỉ xem kết quả, không nút thao tác; công ty B → 404', async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const manager = await join(page, browser, 'manager', departmentId, 'Nguyễn Thị Lan');
  const member = await join(page, browser, 'member', departmentId, 'Hoàng Văn Việt');
  // Each viewer sees the review of the version they sent (spec reviews: a manager sees version
  // reviews they sent, not their department members'). The owner runs one trial on each.
  let last = { reviewId: '', runId: '', fileUrl: '' };
  for (const [viewer, name] of [
    [manager.page, 'phieu-giao-truong-phong'],
    [member.page, 'phieu-giao-nhan-vien'],
  ] as const) {
    const reviewId = await scriptReview(viewer, name);
    await page.goto(`/reviews/${reviewId}`);
    await startTrial(page, 'tao_phieu.py', 'don-hang-gia.xlsx');
    await expect(runStatus(page)).toHaveText(vi['reviews.run.status.succeeded'], {
      timeout: 15_000,
    });
    const body = await apiCall<{
      script: { trialRuns: Array<{ id: string; outputs: Array<{ id: string }> }> };
    }>(page, 'GET', `/api/reviews/${reviewId}`);
    const run = body.script.trialRuns[0];
    const output = run?.outputs[0];
    expect(output, 'trial output').toBeDefined();
    const fileUrl = `/api/skill-runs/${run?.id}/files/${output?.id}`;
    last = { reviewId, runId: run?.id ?? '', fileUrl };

    // Script and result, the fake file's name, no action buttons, the output downloads.
    await viewer.goto(`/reviews/${reviewId}`);
    await tab(viewer, 'reviews.part.script').click();
    await fileButton(viewer, 'tao_phieu.py').click();
    await expect(detail(viewer)).toContainText('Tạo phiếu cho đơn hàng');
    await expect(fileButton(viewer, 'tao_phieu.py')).toContainText(vi['reviews.script.unseen']);
    await tab(viewer, 'reviews.part.trial').click();
    await expect(detail(viewer)).toContainText(vi['reviews.trial.viewOnly']);
    await expect(detail(viewer)).toContainText('don-hang-gia.xlsx');
    await expect(runStatus(viewer)).toHaveText(vi['reviews.run.status.succeeded']);
    await expect(detail(viewer).locator('input[type=file]')).toHaveCount(0);
    await expect(startButton(viewer)).toHaveCount(0);
    await expect(button(detail(viewer), 'reviews.trial.stop')).toHaveCount(0);
    await expect(button(viewer, 'reviews.decide.full')).toHaveCount(0);
    await expect(
      detail(viewer).getByRole('link', { name: new RegExp(OUTPUT.replace('.', '\\.')) }),
    ).toBeVisible();
    const download = await viewer.request.get(fileUrl);
    expect(download.status(), `output for viewer: ${await download.text()}`).toBe(200);
  }
  const { reviewId, runId, fileUrl } = last;

  // Company B's admin: the page says not found; every script API answers 404.
  const other = await browser.newContext();
  const b = await other.newPage();
  await ownerCompany(b, 'Nhựa Bình Minh');
  await b.goto(`/reviews/${reviewId}`);
  await expect(b.getByText(vi['reviews.notFound'], { exact: true })).toBeVisible();
  const calls: Array<[string, string, unknown?]> = [
    ['GET', `/api/reviews/${reviewId}/scripts/scripts/tao_phieu.py`],
    ['DELETE', `/api/reviews/${reviewId}/trial-files/don-hang-gia.xlsx`],
    [
      'POST',
      `/api/reviews/${reviewId}/trial-runs`,
      { script: 'scripts/tao_phieu.py', inputs: [], scanRevision: 0 },
    ],
    ['POST', `/api/reviews/${reviewId}/trial-runs/${runId}/stop`],
    ['GET', fileUrl],
  ];
  for (const [method, path, data] of calls) {
    const res = await b.request.fetch(path, {
      method,
      headers: { origin: ORIGIN },
      ...(data === undefined ? {} : { data }),
    });
    expect(res.status(), `${method} ${path}`).toBe(404);
  }
  const put = await b.request.fetch(`/api/reviews/${reviewId}/trial-files/khac.xlsx`, {
    method: 'PUT',
    headers: { origin: ORIGIN, 'content-type': 'application/octet-stream' },
    data: Buffer.from('x'),
  });
  expect(put.status(), 'PUT trial file').toBe(404);
  await other.close();
  await manager.close();
  await member.close();
});

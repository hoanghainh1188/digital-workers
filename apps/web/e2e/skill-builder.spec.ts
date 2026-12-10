import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-skill-builder-ui half 1 end to end (task 3.4): the builder screen with the fake
 * assistant of the e2e server (task 3.1). A story with `e2e:hoi-lai` gets two questions and a
 * draft that misses its steps; the answer gets the full draft. /__e2e/skill-builder/spend and
 * /expire (task 3.2) reach the cap and the 2-hour end without waiting.
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const API = 'http://127.0.0.1:4310';
const EMAILS = `${API}/__e2e/emails`;
const WIDTHS = [320, 768, 1024, 1440] as const;
const SESSIONS = '/api/skill-builder/sessions';
const TITLE = 'Xác nhận đơn hàng đại lý';
const STORY =
  'Khi đại lý nhắn đặt hàng, em kiểm tồn kho rồi soạn tin xác nhận đơn gửi lại. e2e:hoi-lai';
const ANSWER = 'Chiết khấu theo hạng đại lý. Chỉ soạn nháp cho mình xem.';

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

/** Owner signs up and verifies (trial credit); returns the company id. */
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
  const res = await page.request.get('/api/me', { headers: { origin: ORIGIN } });
  return ((await res.json()) as { company: { id: string } }).company.id;
}

async function apiPost<T>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(path, { headers: { origin: ORIGIN }, data });
  expect(res.status(), `POST ${path}: ${await res.text()}`).toBeLessThan(400);
  return (await res.json()) as T;
}

/** An invited Member of the owner's new department, signed in on their own context. */
async function member(
  owner: Page,
  browser: Browser,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const { id: departmentId } = await apiPost<{ id: string }>(owner, '/api/departments', {
    name: vi['departments.suggest.sales'],
  });
  const email = uniqueEmail('member');
  await apiPost(owner, '/api/invitations', { emails: [email], role: 'member', departmentId });
  const invite = await linkTo(owner, email, /\/invite#token=/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(invite.pathname + invite.hash);
  await page.getByLabel(vi['signup.name']).fill('Hoàng Văn Việt');
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: vi['invite.submit'] }).click();
  await expect(page).toHaveURL('/');
  return { page, close: () => context.close() };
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

/** Screenshots at the four widths, no horizontal scroll, and axe at the widest. */
async function shoot(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    expect(await overflow(page), `${name} @${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({
      path: test.info().outputPath(`skill-builder-${name}-${width}.png`),
      fullPage: true,
    });
  }
  await expectNoSeriousA11y(page, name);
}

/** Tells the story and starts; returns the new session's id. */
async function startSession(page: Page, story = STORY): Promise<string> {
  await page.goto('/skills/builder');
  await page.getByLabel(vi['builder.start.story']).fill(story);
  const opened = page.waitForResponse(
    (res) => res.url().endsWith(SESSIONS) && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: vi['builder.start.submit'], exact: true }).click();
  const { id } = (await (await opened).json()) as { id: string };
  return id;
}

const answerBox = (page: Page) => page.getByLabel(vi['builder.chat.input']);
async function answer(page: Page, text: string) {
  await answerBox(page).fill(text);
  await page.getByRole('button', { name: vi['builder.chat.send'], exact: true }).click();
}

async function e2ePost(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`${API}${path}`, { data });
  expect(res.ok(), await res.text()).toBe(true);
}

test('kể → hỏi lại → nháp → lưu; Nhân viên: file, tên trùng → đổi tên; công ty B', async ({
  page,
  browser,
}) => {
  await ownerCompany(page, 'Gốm An Phú');

  // The library tab leads to the builder; the page opens no session by itself.
  await page.goto('/skills');
  await page.getByRole('link', { name: vi['skills.tab.story'] }).click();
  await expect(page).toHaveURL('/skills/builder');
  await expect(page.getByRole('heading', { name: vi['builder.title.create'] })).toBeVisible();
  await expect(page.getByText(vi['builder.replaceNote'])).toBeVisible();
  await shoot(page, 'start');

  const sessionId = await startSession(page);

  // Turn 1: what it understood, two numbered questions, a draft with a missing section.
  await expect(page.getByText('Chiết khấu theo gì: hạng đại lý', { exact: false })).toBeVisible();
  await expect(page.getByText('Tin xác nhận gửi luôn cho đại lý', { exact: false })).toBeVisible();
  await expect(page.getByRole('list', { name: vi['builder.chat.log'] })).toContainText(
    fill(vi['builder.chat.round'], { n: 1, max: 3 }),
  );
  await expect(page.locator('mark[data-section]').first()).toBeVisible();
  await expect(answerBox(page)).toBeEnabled();
  await shoot(page, 'asking');

  // The answer: the full draft, no missing section left.
  await answer(page, ANSWER);
  await expect(page.getByText('Xong bản nháp, đủ 5 mục.')).toBeVisible();
  await expect(page.locator('mark[data-section]')).toHaveCount(0);
  await expect(page.getByText(vi['builder.check.noMarkers'])).toBeVisible();
  await shoot(page, 'draft');

  // Save: the skill is a Draft of the library, and the session is gone.
  await page.getByRole('button', { name: vi['builder.save'], exact: true }).click();
  await expect(
    page.getByRole('heading', { name: fill(vi['builder.saved.title'], { title: TITLE }) }),
  ).toBeVisible();
  await shoot(page, 'saved');
  const gone = await page.request.get(`${SESSIONS}/${sessionId}`, { headers: { origin: ORIGIN } });
  expect(gone.status()).toBe(404);

  // Nothing left to lose: leaving asks nothing.
  await page.getByRole('link', { name: vi['builder.saved.open'] }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  // Company B: the same name is free there, and A's session id reads nothing.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await ownerCompany(otherPage, 'Gốm Bình Minh');
  const peek = await otherPage.request.get(`${SESSIONS}/${sessionId}`, {
    headers: { origin: ORIGIN },
  });
  expect(peek.status()).toBe(404);
  await startSession(otherPage);
  await answer(otherPage, ANSWER);
  await expect(otherPage.getByText('Xong bản nháp, đủ 5 mục.')).toBeVisible();
  await expect(otherPage.getByText(vi['builder.check.nameFree'])).toBeVisible();
  await other.close();

  // A Member tells the story with a file; the name is taken in A, so they rename and save.
  const staff = await member(page, browser);
  const mine = staff.page;
  await mine.goto('/skills/builder');
  await mine.getByLabel(vi['builder.start.story']).fill(STORY);
  await mine.locator('#builder-files').setInputFiles({
    name: 'bang-gia.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('ma,gia\nBH-12,180000\n'),
  });
  await expect(mine.getByText('bang-gia.csv')).toBeVisible();
  await mine.getByRole('button', { name: vi['builder.start.submit'], exact: true }).click();
  await expect(mine.getByText('references/bang-gia.csv')).toBeVisible();
  await answer(mine, ANSWER);
  await expect(mine.getByText('Xong bản nháp, đủ 5 mục.')).toBeVisible();
  await expect(
    mine.getByText(fill(vi['builder.check.nameTaken'], { name: 'xac-nhan-don-dai-ly' })),
  ).toBeVisible();
  const save = mine.getByRole('button', { name: vi['builder.save'], exact: true });
  await expect(save).toBeDisabled();
  const newName = mine.getByLabel(vi['builder.check.newName']);
  await expect(newName).not.toHaveValue('');
  await newName.fill('xac-nhan-don-dai-ly-mien-bac');
  await mine.getByRole('button', { name: vi['builder.check.rename'] }).click();
  await expect(mine.getByText(vi['builder.check.nameFree'])).toBeVisible();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    mine.getByRole('heading', { name: fill(vi['builder.saved.title'], { title: TITLE }) }),
  ).toBeVisible();
  await mine.goto('/skills');
  await expect(mine.getByText('xac-nhan-don-dai-ly-mien-bac')).toBeVisible();
  await staff.close();
});

test('trần chi phí, rời trang, phiên ở tab khác và hết hạn', async ({ page, browser }) => {
  const companyId = await ownerCompany(page, 'Gốm Hạ Long');
  const sessionId = await startSession(page);
  await expect(answerBox(page)).toBeEnabled();

  // The session cap: the next turn stops, the callout says why, saving still works.
  await e2ePost(page, '/__e2e/skill-builder/spend', { companyId, sessionId, vnd: 20_000 });
  await answer(page, ANSWER);
  await expect(page.getByText(vi['builder.error.session_cap']).first()).toBeVisible();
  await expect(answerBox(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: vi['builder.save'], exact: true })).toBeEnabled();
  await shoot(page, 'capped');

  // Leaving asks first; "Ở lại" keeps the session, "Bỏ phiên" ends it.
  await page.getByRole('main').getByRole('link', { name: vi['builder.crumb'] }).click();
  const leave = page.getByRole('alertdialog', { name: vi['builder.leave.title'] });
  await expect(leave).toBeVisible();
  await leave.getByRole('button', { name: vi['builder.leave.stay'] }).click();
  await expect(page).toHaveURL('/skills/builder');
  await page.getByRole('main').getByRole('link', { name: vi['builder.crumb'] }).click();
  await page
    .getByRole('alertdialog', { name: vi['builder.leave.title'] })
    .getByRole('button', { name: vi['builder.leave.go'] })
    .click();
  await expect(page).toHaveURL(/\/skills(\?.*)?$/);
  const ended = await page.request.get(`${SESSIONS}/${sessionId}`, { headers: { origin: ORIGIN } });
  expect(ended.status()).toBe(404);

  // A reload forgets the session (it lives in the page only): back to Bắt đầu.
  await startSession(page);
  await expect(answerBox(page)).toBeEnabled();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.getByLabel(vi['builder.start.story'])).toBeVisible();

  // A second tab opens its own session: this tab's session ends "elsewhere".
  await startSession(page);
  await expect(answerBox(page)).toBeEnabled();
  const second = await page.context().newPage();
  await startSession(second);
  await expect(answerBox(second)).toBeEnabled();
  await answer(page, ANSWER);
  await expect(page.getByText(vi['builder.ended.elsewhere'])).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await page.getByRole('button', { name: vi['builder.ended.copy'] }).click();
  await expect(page.getByText(vi['builder.ended.copied'])).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    'name: "xac-nhan-don-dai-ly"',
  );
  await second.close();

  await expectExpiry(browser);
});

/** A fresh tab with a fake clock: the reminder near 2 hours, then "hết hạn" after the sweep. */
async function expectExpiry(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const companyId = await ownerCompany(page, 'Gốm Cửa Lò');
  await page.clock.install();
  const sessionId = await startSession(page);
  await expect(answerBox(page)).toBeEnabled();

  await page.clock.fastForward('01:50:00');
  await expect(page.getByText(vi['builder.expiry.warning'])).toBeVisible();

  await e2ePost(page, '/__e2e/skill-builder/expire', { companyId, sessionId });
  await page.clock.fastForward('00:15:00');
  await answer(page, ANSWER);
  await expect(page.getByText(vi['builder.ended.expired'])).toBeVisible();
  await shoot(page, 'expired');
  await page.getByRole('button', { name: vi['builder.ended.new'] }).click();
  await expect(page.getByLabel(vi['builder.start.story'])).toBeVisible();
  await context.close();
}

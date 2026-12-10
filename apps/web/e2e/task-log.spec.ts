import AxeBuilder from '@axe-core/playwright';
import { stopReasonText } from '@dw/core/review';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';
import { formatVnd } from '../src/lib/money.ts';

/**
 * Change add-skill-scripts-ui half 2 end to end (task 4.6): tab "Việc đã làm" of the worker
 * profile. The Tasks and the script run are written by the e2e server's
 * /__e2e/tasks-with-script-run hook the way the runner records them (task 4.5).
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const API = 'http://127.0.0.1:4310';
const EMAILS = `${API}/__e2e/emails`;
const WIDTHS = [320, 768, 1024, 1440] as const;
const OUTPUT = 'phieu-DH-1042.pdf';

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

async function join(owner: Page, browser: Browser, departmentId: string, name: string) {
  const email = uniqueEmail('member');
  await apiCall(owner, 'POST', '/api/invitations', {
    emails: [email],
    role: 'member',
    departmentId,
  });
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

async function probationWorker(owner: Page, departmentId: string): Promise<string> {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name: 'An',
    departmentId,
    templateId: 'quote-assistant',
  });
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'startProbation',
    expectedStatus: 'draft',
  });
  return id;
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
      path: test.info().outputPath(`task-log-${name}-${width}.png`),
      fullPage: true,
    });
  }
  await expectNoSeriousA11y(page, name);
}

const tasksTab = (page: Page) => page.getByRole('tab', { name: vi['profile.tab.tasks'] });
const taskRow = (page: Page, source: 'tasks.source.telegram' | 'tasks.source.web') =>
  page.locator('.task-row').filter({ hasText: vi[source] });

test('tab Việc đã làm: empty, keyboard disclosure, script run, download; Member and company B', async ({
  page,
  browser,
}) => {
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const me = await apiCall<{ member: { id: string }; company: { id: string } }>(
    page,
    'GET',
    '/api/me',
  );
  const workerId = await probationWorker(page, departmentId);

  // A worker with no Task yet.
  await page.goto(`/workers/${workerId}`);
  await tasksTab(page).click();
  await expect(page).toHaveURL(new RegExp(`/workers/${workerId}\\?tab=tasks`));
  await expect(page.getByRole('heading', { name: vi['tasks.empty.title'] })).toBeVisible();
  await expect(page.getByText(fill(vi['profile.tab.soon'], { n: 5 }))).toHaveCount(0);

  const seeded = await page.request.post(`${API}/__e2e/tasks-with-script-run`, {
    data: { companyId: me.company.id, workerId, requestedByMemberId: me.member.id },
  });
  expect(seeded.ok(), await seeded.text()).toBe(true);
  await page.reload();

  // Newest first: the Telegram Task with a script run, then the stopped web Task.
  const scriptRow = taskRow(page, 'tasks.source.telegram');
  await expect(scriptRow).toHaveAttribute('aria-expanded', 'false');
  await expect(scriptRow).toContainText(fill(vi['tasks.scriptRuns'], { n: 1 }));
  await expect(scriptRow).toContainText(formatVnd(3110));
  await expect(page.locator('.task-row').first()).toContainText(vi['tasks.source.telegram']);

  // Keyboard: focus the row and press Enter.
  await scriptRow.focus();
  await page.keyboard.press('Enter');
  await expect(scriptRow).toHaveAttribute('aria-expanded', 'true');
  const run = page.locator('.srun').first();
  await expect(run.locator('code')).toHaveText('scripts/tao_phieu.py');
  await expect(run).toContainText(vi['reviews.run.status.succeeded']);
  await expect(run).toContainText(fill(vi['tasks.duration.s'], { s: 18 }));
  await expect(run).toContainText(formatVnd(1260));
  await expect(run).toContainText('don-hang-DH-1042.xlsx');
  await expect(run.getByRole('link', { name: 'don-hang-DH-1042.xlsx' })).toHaveCount(0);

  // Space opens the stopped Task: its reason is in the body, so narrow screens keep it.
  const stoppedRow = taskRow(page, 'tasks.source.web');
  await stoppedRow.focus();
  await page.keyboard.press('Space');
  await expect(stoppedRow).toHaveAttribute('aria-expanded', 'true');
  const stoppedBody = page.locator(`#${await stoppedRow.getAttribute('aria-controls')}`);
  await expect(stoppedBody).toContainText(stopReasonText('max_charge'));
  await expect(stoppedBody.locator('.srun')).toHaveCount(0);

  await shoot(page, 'open');

  // The output file links to /files/<run>/<file>, which downloads it.
  await page.setViewportSize({ width: 1440, height: 900 });
  const download = page.waitForEvent('download');
  await run.getByRole('link', { name: fill(vi['tasks.file.download'], { name: OUTPUT }) }).click();
  await expect(page).toHaveURL(/\/files\/[0-9a-f-]+\/[0-9a-f-]+$/);
  expect((await download).suggestedFilename()).toBe(OUTPUT);

  // A Member of the same department has no tab, even from a ?tab=tasks link; the API says 403.
  const member = await join(page, browser, departmentId, 'Hoàng Văn Việt');
  await member.page.goto(`/workers/${workerId}?tab=tasks`);
  await expect(member.page.getByRole('tab', { name: vi['profile.tab.profile'] })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(tasksTab(member.page)).toHaveCount(0);
  const forbidden = await member.page.request.get(`/api/workers/${workerId}/tasks`);
  expect(forbidden.status()).toBe(403);
  await member.close();

  // Company B's Owner calling company A's task log → 404.
  const other = await browser.newContext();
  const ownerB = await other.newPage();
  await ownerCompany(ownerB, 'Công ty B');
  const notFound = await ownerB.request.get(`/api/workers/${workerId}/tasks`);
  expect(notFound.status()).toBe(404);
  await other.close();
});

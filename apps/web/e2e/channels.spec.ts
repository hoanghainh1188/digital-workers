import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-channel-telegram-ui half 1 end to end (tasks 3.2–3.4): tab "Kênh chat" of the
 * worker profile against the fake Telegram / Zalo APIs of the e2e server (design D7).
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const API = 'http://127.0.0.1:4310';
const EMAILS = `${API}/__e2e/emails`;
const WIDTHS = [320, 768, 1024, 1440] as const;

const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const telegramToken = () =>
  `${100_000_000 + Math.floor(Math.random() * 800_000_000)}:${randomBytes(27).toString('base64url')}`;
const zaloToken = () =>
  `${1000 + Math.floor(Math.random() * 9_000_000)}:${randomBytes(30).toString('base64url')}`;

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

async function e2e(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`${API}${path}`, { data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(400);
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
      path: test.info().outputPath(`channels-${name}-${width}.png`),
      fullPage: true,
    });
  }
  await expectNoSeriousA11y(page, name);
}

const card = (page: Page, kind: 'telegram' | 'zalo') =>
  page.getByRole('region', { name: vi[`channels.${kind}`], exact: true });

test('tab Kênh chat: connect Telegram, groups, Zalo; read-only Member; company B', async ({
  page,
  browser,
}) => {
  const departmentId = await ownerCompany(page, 'Gốm An Phú');
  const me = await apiCall<{ company: { id: string } }>(page, 'GET', '/api/me');
  const workerId = await probationWorker(page, departmentId);

  await page.goto(`/workers/${workerId}`);
  await page.getByRole('tab', { name: vi['profile.tab.channels'] }).click();
  await expect(page).toHaveURL(new RegExp(`/workers/${workerId}\\?tab=channels`));
  // Probation: only web chat for now, but the bot can be connected (#146).
  await expect(page.getByText(fill(vi['channels.note.trial'], { worker: 'An' }))).toBeVisible();

  // Telegram: a token the fake API does not know, then a real one.
  const telegram = card(page, 'telegram');
  const tokenField = telegram.getByLabel(vi['channels.setup.token.telegram']);
  const wrong = telegramToken();
  await tokenField.fill(wrong);
  await telegram.getByRole('button', { name: vi['channels.setup.submit'] }).click();
  await expect(telegram.getByText(vi['channels.error.TOKEN_INVALID'])).toBeVisible();
  await expect(tokenField).toHaveValue('');

  const token = telegramToken();
  const username = `AnGomAnPhu${Date.now() % 100_000}Bot`;
  await e2e(page, '/__e2e/bots', { kind: 'telegram', token, username, name: 'An – Gốm An Phú' });
  await tokenField.fill(token);
  await telegram.getByRole('button', { name: vi['channels.setup.submit'] }).click();
  await expect(telegram.getByText(`@${username}`)).toBeVisible();
  await expect(telegram.getByText(vi['channels.state.active'])).toBeVisible();
  await expect(telegram.getByText(vi['channels.bot.tokenSet'])).toBeVisible();
  // D3: the token is gone from the page once sent.
  expect(await page.content()).not.toContain(token.split(':')[1]);

  // A pending group: register, then unregister through the confirm (Huỷ first keeps it).
  await e2e(page, '/__e2e/telegram-group-pending', {
    companyId: me.company.id,
    workerId,
    title: 'Đại lý miền Trung',
  });
  await page.reload();
  const groups = page.getByRole('region', { name: vi['channels.groups.title'] });
  await expect(groups.getByText(fill(vi['channels.groups.pending'], { n: 1 }))).toBeVisible();
  await groups.getByRole('button', { name: vi['channels.group.register'] }).click();
  await expect(groups.getByText(fill(vi['channels.groups.registered'], { n: 1 }))).toBeVisible();
  await expect(
    telegram.getByText(fill(vi['channels.bot.groupCount'], { registered: 1, pending: 0 })),
  ).toBeVisible();

  await shoot(page, 'full');

  await groups.getByRole('button', { name: vi['channels.group.unregister'] }).click();
  const unregister = page.getByRole('alertdialog');
  await expect(unregister).toContainText(vi['channels.unregister.desc']);
  await shoot(page, 'dialog');
  await unregister.getByRole('button', { name: vi['channels.cancel'], exact: true }).click();
  await expect(groups.getByText(fill(vi['channels.groups.registered'], { n: 1 }))).toBeVisible();
  await groups.getByRole('button', { name: vi['channels.group.unregister'] }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: vi['channels.unregister.confirm'] })
    .click();
  await expect(groups.getByText(fill(vi['channels.groups.left'], { n: 1 }))).toBeVisible();

  // Zalo: connect, then remove through the confirm; Huỷ calls nothing.
  const zalo = card(page, 'zalo');
  const zToken = zaloToken();
  await e2e(page, '/__e2e/bots', {
    kind: 'zalo',
    token: zToken,
    username: 'bot.ANGOMANP',
    name: 'An Zalo',
  });
  await zalo.getByLabel(vi['channels.setup.token.zalo']).fill(zToken);
  await zalo.getByRole('button', { name: vi['channels.setup.submit'] }).click();
  await expect(zalo.getByText('An Zalo')).toBeVisible();

  const deletes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'DELETE') deletes.push(request.url());
  });
  await zalo.getByRole('button', { name: vi['channels.bot.remove'] }).click();
  const remove = page.getByRole('alertdialog');
  await expect(remove).toContainText(vi['channels.remove.zalo.links']);
  await remove.getByRole('button', { name: vi['channels.cancel'], exact: true }).click();
  expect(deletes).toEqual([]);
  await zalo.getByRole('button', { name: vi['channels.bot.remove'] }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: vi['channels.remove.confirm'] })
    .click();
  await expect(zalo.getByLabel(vi['channels.setup.token.zalo'])).toBeVisible();
  expect(deletes).toHaveLength(1);

  // A Member of the worker's department: name, @username and status, no buttons.
  const member = await join(page, browser, departmentId, 'Lê Thu Hà');
  await member.page.goto(`/workers/${workerId}?tab=channels`);
  const panel = member.page.getByRole('tabpanel');
  await expect(panel.getByText(`@${username}`)).toBeVisible();
  await expect(panel.getByText(vi['channels.note.viewer.link'])).toBeVisible();
  // No link until /chat-accounts exists (half 2, task 4.1).
  await expect(panel.getByRole('link', { name: vi['channels.note.viewer.link'] })).toHaveCount(0);
  await expect(panel.getByRole('button')).toHaveCount(0);
  await expect(panel.getByText(vi['channels.bot.token'])).toHaveCount(0);
  await expect(panel.getByText(vi['channels.groups.title'])).toHaveCount(0);
  await shoot(member.page, 'readonly');
  await member.close();

  // Company B sees nothing of company A's worker.
  const other = await browser.newContext();
  const b = await other.newPage();
  await ownerCompany(b, 'Công ty Bình Minh');
  await b.goto(`/workers/${workerId}?tab=channels`);
  await expect(b.getByText(vi['app.error.generic'])).toBeVisible();
  await expect(b.getByText(`@${username}`)).toHaveCount(0);
  const brief = await b.request.get(`/api/workers/${workerId}/channels`, {
    headers: { origin: ORIGIN },
  });
  expect(brief.status()).toBe(404);
  expect(await brief.text()).not.toContain(username);
  await other.close();
});

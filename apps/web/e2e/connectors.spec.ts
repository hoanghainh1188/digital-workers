import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-connector-google-sheets, tasks 7.2–7.4: the Connector page, the worker's
 * "Quyền dữ liệu" tab and the Sheets approval card, end to end. Every key connects to the e2e
 * server's in-memory Google; `sheets:<file uuid> <range> <value>` in a chat message makes the
 * fake model call `sheets_update_cells` (apps/api/test/e2e-server.ts).
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const EMAILS = 'http://127.0.0.1:4310/__e2e/emails';
/** Must match E2E_SHEETS in apps/api/test/e2e-server.ts. */
const SHEETS = {
  orders: 'e2eOrders2026xxxxxxxxxxx1',
  private: 'e2ePrivate2026xxxxxxxxxx2',
} as const;
const PRIVATE_KEY_MARK = 'e2e-private-key-body-never-shown';

const unique = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const uniqueEmail = (label: string) => `${unique(label)}@example.com`;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const sheetLink = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit#gid=0`;

/** A service account key of its own: an identity binds to the first company for good. */
function serviceAccountKey() {
  const email = `${unique('dw')}@acme-e2e.iam.gserviceaccount.com`;
  const json = JSON.stringify({
    type: 'service_account',
    project_id: 'acme-e2e',
    private_key_id: 'k1',
    private_key: `-----BEGIN PRIVATE KEY-----\n${PRIVATE_KEY_MARK}\n-----END PRIVATE KEY-----\n`,
    client_email: email,
    token_uri: 'https://oauth2.googleapis.com/token',
  });
  return { email, json };
}

async function linkTo(request: APIRequestContext, to: string, pattern: RegExp): Promise<URL> {
  let found = '';
  await expect
    .poll(async () => {
      const res = await request.get(`${EMAILS}?to=${encodeURIComponent(to)}`);
      const emails = (await res.json()) as Array<{ text: string }>;
      const text = [...emails].reverse().find((email) => pattern.test(email.text))?.text ?? '';
      found = text.match(/https?:\/\/\S+/g)?.find((url) => pattern.test(url)) ?? '';
      return found !== '';
    })
    .toBe(true);
  return new URL(found);
}

async function apiCall<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await page.request.fetch(path, {
    method,
    headers: { origin: ORIGIN },
    ...(data === undefined ? {} : { data }),
  });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (res.status() === 204 ? null : await res.json()) as T;
}

/** Owner signs up and verifies, creates "Kinh doanh". */
async function ownerCompany(page: Page): Promise<{ departmentId: string; ownerId: string }> {
  const ownerEmail = uniqueEmail('owner');
  await page.goto('/signup');
  await page.getByLabel(vi['signup.companyName']).fill('Gốm An Phú');
  await page.getByLabel(vi['signup.name']).fill('Trần Minh Đức');
  await page.getByLabel(vi['signup.email']).fill(ownerEmail);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox', { name: vi['signup.terms'] }).check();
  await page.getByRole('button', { name: vi['signup.submit'] }).click();
  await expect(page).toHaveURL('/');
  const verify = await linkTo(page.request, ownerEmail, /verify-email/);
  await page.goto(verify.pathname + verify.search);
  await expect(page.getByText(vi['verify.success'])).toBeVisible();
  const created = await apiCall<{ id: string }>(page, 'POST', '/api/departments', {
    name: vi['departments.suggest.sales'],
  });
  const me = await apiCall<{ member: { id: string } }>(page, 'GET', '/api/me');
  return { departmentId: created.id, ownerId: me.member.id };
}

/** Someone invited with `role` signs up in a browser context of their own. */
async function join(
  owner: Page,
  browser: Browser,
  departmentId: string,
  role: 'admin' | 'manager' | 'member',
  name: string,
) {
  const email = uniqueEmail(role);
  await apiCall(owner, 'POST', '/api/invitations', { emails: [email], role, departmentId });
  const invite = await linkTo(owner.request, email, /\/invite#token=/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(invite.pathname + invite.hash);
  await page.getByLabel(vi['signup.name']).fill(name);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: vi['invite.submit'] }).click();
  await expect(page).toHaveURL('/');
  return { page, close: () => context.close() };
}

/** An active worker of the Owner in `departmentId`. */
async function activeWorker(owner: Page, departmentId: string, ownerId: string, name: string) {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name,
    departmentId,
    templateId: 'quote-assistant',
  });
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'startProbation',
    expectedStatus: 'draft',
  });
  await apiCall(owner, 'PUT', `/api/workers/${id}/testers`, { memberIds: [ownerId] });
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'activate',
    expectedStatus: 'probation',
  });
  return id;
}

/** Connected through the API, with "Đơn hàng 2026" added; returns the file's id. */
async function connectWithOrders(page: Page): Promise<string> {
  await apiCall(page, 'PUT', '/api/connectors/google_sheets', {
    credentials: serviceAccountKey().json,
  });
  const file = await apiCall<{ id: string }>(
    page,
    'POST',
    '/api/connectors/google_sheets/resources',
    {
      link: sheetLink(SHEETS.orders),
    },
  );
  return file.id;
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
    serious.map(
      (violation) => `${violation.id}: ${violation.nodes.map((n) => n.target).join(' | ')}`,
    ),
    `axe (${label})`,
  ).toEqual([]);
}

test.describe('Google Sheets connector (change 9)', () => {
  test('Admin kết nối, thêm file (lỗi chưa chia sẻ có email), gỡ file, gỡ kết nối; khoá không hiện lại', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const { departmentId } = await ownerCompany(page);
    const admin = await join(page, browser, departmentId, 'admin', 'Lê Thu Hà');
    const a = admin.page;
    const key = serviceAccountKey();

    await a.getByRole('link', { name: vi['shell.nav.connectors'] }).click();
    await expect(a).toHaveURL('/connectors');
    await expect(a.getByRole('list', { name: vi['connectors.steps.label'] })).toBeVisible();
    await a.getByLabel(vi['connectors.key']).fill(key.json);
    await a.getByRole('button', { name: vi['connectors.connect'], exact: true }).click();

    await expect(a.getByText(vi['connectors.configured'])).toBeVisible();
    await expect(a.getByTestId('service-account-email')).toHaveText(key.email);
    await expect(a.getByText(vi['connectors.status.active'])).toBeVisible();
    // The key is never shown again, on the page or by the API.
    await expect(a.getByLabel(vi['connectors.key'])).toHaveCount(0);
    expect(await a.content()).not.toContain(PRIVATE_KEY_MARK);
    const view = await a.request.get('/api/connectors', { headers: { origin: ORIGIN } });
    expect(await view.text()).not.toContain(PRIVATE_KEY_MARK);

    // A file not shared with the service account: the sentence names the email.
    await a.getByRole('button', { name: vi['connectors.files.add'] }).click();
    const add = a.getByRole('dialog', { name: vi['connectors.files.add.title'] });
    await add.getByLabel(vi['connectors.files.link']).fill(sheetLink(SHEETS.private));
    await add.getByRole('button', { name: vi['connectors.files.add.save'] }).click();
    await expect(add.getByRole('alert')).toContainText(
      fill(vi['connectors.error.notShared'], { email: key.email }),
    );
    await add.getByLabel(vi['connectors.files.link']).fill(sheetLink(SHEETS.orders));
    await add.getByRole('button', { name: vi['connectors.files.add.save'] }).click();
    await expect(add).toHaveCount(0);
    const row = a.getByRole('row', { name: /Đơn hàng 2026/ });
    await expect(row).toBeVisible();

    await row
      .getByRole('button', {
        name: fill(vi['connectors.files.remove.label'], { title: 'Đơn hàng 2026' }),
      })
      .click();
    await a
      .getByRole('alertdialog')
      .getByRole('button', { name: vi['connectors.files.remove'], exact: true })
      .click();
    await expect(a.getByText(vi['connectors.files.empty'])).toBeVisible();

    await a.getByRole('button', { name: vi['connectors.remove'] }).click();
    const confirm = a.getByRole('alertdialog', { name: vi['connectors.remove.title'] });
    await expect(confirm).toContainText(vi['connectors.remove.identity']);
    await confirm.getByRole('button', { name: vi['connectors.remove.confirm'] }).click();
    await expect(a.getByText(vi['connectors.notConnected'])).toBeVisible();
    await expect(a.getByLabel(vi['connectors.key'])).toHaveValue('');
    await admin.close();
  });

  test('Trưởng phòng không thấy mục Connector; mở /connectors nhận trang không có quyền', async ({
    page,
    browser,
  }) => {
    test.setTimeout(60_000);
    const { departmentId } = await ownerCompany(page);
    await page.goto('/');
    await expect(page.getByRole('link', { name: vi['shell.nav.connectors'] })).toBeVisible();
    const manager = await join(page, browser, departmentId, 'manager', 'Phạm Quốc Bảo');
    const m = manager.page;
    await expect(m.getByRole('link', { name: vi['shell.nav.approvals'] })).toBeVisible();
    await expect(m.getByRole('link', { name: vi['shell.nav.connectors'] })).toHaveCount(0);
    await m.goto('/connectors');
    await expect(m.getByRole('alert')).toHaveText(vi['connectors.forbidden']);
    await expect(m.getByLabel(vi['connectors.key'])).toHaveCount(0);
    await manager.close();
  });

  test('tab Quyền dữ liệu: Owner cấp Ghi (ghi chú rủi ro cao), đổi, thu hồi; Nhân viên chỉ xem', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    await connectWithOrders(page);
    const workerId = await activeWorker(page, departmentId, ownerId, 'Mai · Đơn hàng');

    await page.goto(`/workers/${workerId}?tab=grants`);
    await expect(page.getByRole('tab', { name: vi['profile.tab.data'] })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByText(vi['grants.empty'])).toBeVisible();
    await page.getByRole('button', { name: vi['grants.add'] }).click();
    const dialog = page.getByRole('dialog', { name: vi['grants.dialog.title'] });
    await dialog.getByLabel(vi['grants.dialog.level']).selectOption('write');
    await expect(dialog.getByText(vi['grants.note.write'])).toBeVisible();
    await dialog.getByRole('button', { name: vi['grants.dialog.save'] }).click();
    await expect(dialog).toHaveCount(0);

    const level = page.getByLabel(fill(vi['grants.level.label'], { title: 'Đơn hàng 2026' }));
    await expect(level).toHaveValue('write');
    await expect(page.getByText(vi['grants.note.write'])).toBeVisible();
    await level.selectOption('draft');
    await expect(level).toHaveValue('draft');
    await expect(page.getByText(/Chỉ ghi vào trang "Nháp – Mai · Đơn hàng/)).toBeVisible();

    // A Nhân viên of the department sees the list, without anything to change.
    const member = await join(page, browser, departmentId, 'member', 'Đỗ Văn Nam');
    await member.page.goto(`/workers/${workerId}?tab=grants`);
    const row = member.page.getByRole('row', { name: /Đơn hàng 2026/ });
    await expect(row).toContainText(vi['grants.level.draft']);
    await expect(member.page.getByText(vi['grants.readOnly'])).toBeVisible();
    await expect(member.page.getByRole('combobox')).toHaveCount(0);
    await expect(member.page.getByRole('button', { name: vi['grants.add'] })).toHaveCount(0);
    await member.close();

    await page
      .getByRole('button', { name: fill(vi['grants.revoke.label'], { title: 'Đơn hàng 2026' }) })
      .click();
    await expect(page.getByText(vi['grants.empty'])).toBeVisible();
  });

  test('thẻ duyệt ghi Sheets hiện tên file, trang, dải và giá trị', async ({ page }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const fileId = await connectWithOrders(page);
    const workerId = await activeWorker(page, departmentId, ownerId, 'Mai · Đơn hàng');
    await apiCall(page, 'PUT', `/api/workers/${workerId}/grants/${fileId}`, { level: 'write' });

    await page.goto(`/chat/${workerId}`);
    await page
      .getByLabel(vi['chat.composer.input'])
      .fill(`Ghi giúp em sheets:${fileId} D5 Đã giao`);
    await page.getByRole('button', { name: vi['chat.composer.send'] }).click();

    type Item = { id: string; summary: string };
    let created: Item | undefined;
    await expect
      .poll(
        async () => {
          const list = await apiCall<{ items: Item[] }>(page, 'GET', '/api/approvals?box=to_me');
          created = list.items[0];
          return Boolean(created);
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await page.goto(`/approvals/${created?.id}`);
    const summary = page.getByTestId('approval-summary');
    await expect(summary).toContainText('Ghi vào Đơn hàng 2026 · trang Tháng 12 · D5');
    await expect(summary).toContainText('Đã giao');
    await expect(summary).not.toContainText(fileId);
  });

  test('ảnh chụp 320 / 768 / 1024 / 1440: Connector (chưa / đã kết nối) và tab Quyền dữ liệu; axe; không tràn ngang', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const workerId = await activeWorker(page, departmentId, ownerId, 'Mai · Đơn hàng');
    const shoot = async (name: string, path: string) => {
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByText(vi['app.loading'])).toHaveCount(0);
        expect(await overflow(page), `${name} @${width}`).toBeLessThanOrEqual(0);
        await page.screenshot({
          path: testInfo.outputPath(`connectors-${name}-${width}.png`),
          fullPage: true,
        });
        if (width === 320 || width === 1440) await expectNoSeriousA11y(page, `${name} @${width}`);
      }
    };
    await shoot('empty', '/connectors');
    const fileId = await connectWithOrders(page);
    await apiCall(page, 'PUT', `/api/workers/${workerId}/grants/${fileId}`, { level: 'write' });
    await shoot('connected', '/connectors');
    await shoot('grants', `/workers/${workerId}?tab=grants`);
  });
});

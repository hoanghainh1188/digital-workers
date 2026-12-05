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

/** A worker on probation of the Owner in `departmentId`, with the Owner as tester. */
async function probationWorker(owner: Page, departmentId: string, ownerId: string, name: string) {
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
  return id;
}

/** An active worker of the Owner in `departmentId`. */
async function activeWorker(owner: Page, departmentId: string, ownerId: string, name: string) {
  const id = await probationWorker(owner, departmentId, ownerId, name);
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'activate',
    expectedStatus: 'probation',
  });
  return id;
}

interface ReviewDetail {
  readonly scanRevision: number;
  readonly findings: ReadonlyArray<{ readonly id: string; readonly severity: string }> | null;
}

/**
 * Raises a grant of an active worker. A high-risk raise answers 202 with a pending review and
 * keeps the old level (change add-review-and-scanner, spec worker-grants); the Owner then
 * approves that review fully through the API, as the review screen of change 11b will: open
 * it, acknowledge every medium / high finding, write a note.
 */
async function grantThroughReview(page: Page, workerId: string, resourceId: string, level: string) {
  const path = `/api/workers/${workerId}/grants/${resourceId}`;
  const raised = await apiCall<{ reviewId?: string }>(page, 'PUT', path, { level });
  if (!raised.reviewId) return;
  const id = raised.reviewId;
  const detail = await apiCall<ReviewDetail>(page, 'GET', `/api/reviews/${id}`);
  await apiCall(page, 'POST', `/api/reviews/${id}/approve`, {
    scanRevision: detail.scanRevision,
    note: 'Đã kiểm tra quyền ghi với người phụ trách.',
    acknowledged: (detail.findings ?? []).filter((f) => f.severity !== 'low').map((f) => f.id),
  });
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
    const card = a.getByRole('region', { name: vi['connectors.sheets.title'] });
    await a.getByLabel(vi['connectors.key']).fill(key.json);
    await card.getByRole('button', { name: vi['connectors.connect'], exact: true }).click();

    await expect(card.getByText(vi['connectors.configured'])).toBeVisible();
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

    await card.getByRole('button', { name: vi['connectors.remove'] }).click();
    const confirm = a.getByRole('alertdialog', { name: vi['connectors.remove.title'] });
    await expect(confirm).toContainText(vi['connectors.remove.identity']);
    await confirm.getByRole('button', { name: vi['connectors.remove.confirm'] }).click();
    await expect(card.getByText(vi['connectors.notConnected'])).toBeVisible();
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
    // On probation: a high raise for an active worker waits for a review (screen in 11b).
    const workerId = await probationWorker(page, departmentId, ownerId, 'Mai · Đơn hàng');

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
    await grantThroughReview(page, workerId, fileId, 'write');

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
    await grantThroughReview(page, workerId, fileId, 'write');
    await shoot('connected', '/connectors');
    await shoot('grants', `/workers/${workerId}?tab=grants`);
  });
});

/* ---------- Email (change add-connector-email, tasks 7.1–7.4) ---------- */

/** Must match E2E_BAD_MAIL_PASSWORD in apps/api/test/e2e-server.ts. */
const BAD_MAIL_PASSWORD = 'sai-mat-khau';
const MAIL_PASSWORD = 'abcd efgh ijkl mnop';
/** An address of its own: a mailbox binds to the first company for good. */
const mailAddress = () => `${unique('banhang')}@gomanphu.vn`.toLowerCase();

/** Gmail connected through the API, with filter "Đơn hàng Minh Phát"; returns the filter id. */
async function connectMailWithFilter(page: Page): Promise<{ address: string; filterId: string }> {
  const address = mailAddress();
  await apiCall(page, 'PUT', '/api/connectors/email', {
    credentials: JSON.stringify({
      preset: 'gmail',
      address,
      password: MAIL_PASSWORD,
      imap: { host: 'imap.gmail.com', port: 993 },
      smtp: { host: 'smtp.gmail.com', port: 465 },
    }),
  });
  const filter = await apiCall<{ id: string }>(page, 'POST', '/api/connectors/email/resources', {
    name: 'Đơn hàng Minh Phát',
    config: { folder: 'INBOX', senders: ['@minhphat.vn'] },
  });
  return { address, filterId: filter.id };
}

test.describe('Email connector (change 10)', () => {
  test('Admin kết nối Gmail (sai mật khẩu báo lỗi), mật khẩu không hiện lại; Trưởng phòng không thấy Connector', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const { departmentId } = await ownerCompany(page);
    const admin = await join(page, browser, departmentId, 'admin', 'Lê Thu Hà');
    const a = admin.page;
    const address = mailAddress();

    await a.getByRole('link', { name: vi['shell.nav.connectors'] }).click();
    const card = a.getByRole('region', { name: vi['connectors.email.title'], exact: true });
    await expect(card.getByText(vi['connectors.notConnected'])).toBeVisible();
    await expect(card.getByText(vi['connectors.email.guide.gmail'])).toBeVisible();
    await card.getByLabel(vi['connectors.email.address']).fill(address);
    await card.getByLabel(vi['connectors.email.password']).fill(BAD_MAIL_PASSWORD);
    await card.getByRole('button', { name: vi['connectors.email.connect'], exact: true }).click();
    await expect(card.getByRole('alert')).toHaveText(
      vi['connectors.email.error.CREDENTIALS_REJECTED'],
    );

    await card.getByLabel(vi['connectors.email.password']).fill(MAIL_PASSWORD);
    await card.getByRole('button', { name: vi['connectors.email.connect'], exact: true }).click();
    await expect(card.getByText(vi['connectors.configured'])).toBeVisible();
    await expect(card.getByTestId('email-address')).toHaveText(address);
    // The password is never shown again, on the page or by the API.
    await expect(card.getByLabel(vi['connectors.email.password'])).toHaveCount(0);
    expect(await a.content()).not.toContain(MAIL_PASSWORD);
    const view = await a.request.get('/api/connectors', { headers: { origin: ORIGIN } });
    expect(await view.text()).not.toContain(MAIL_PASSWORD);
    await expect(a.getByRole('region', { name: vi['connectors.filters.title'] })).toBeVisible();

    const manager = await join(page, browser, departmentId, 'manager', 'Phạm Quốc Bảo');
    await expect(manager.page.getByRole('link', { name: vi['shell.nav.connectors'] })).toHaveCount(
      0,
    );
    await manager.close();
    await admin.close();
  });

  test('bộ lọc: thêm INBOX + @minhphat.vn rồi gỡ; thư mục Tất cả thư không người gửi phải xác nhận', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await ownerCompany(page);
    await connectMailWithFilter(page);
    await page.goto('/connectors');
    const panel = page.getByRole('region', { name: vi['connectors.filters.title'] });
    await expect(panel.getByRole('row', { name: /Đơn hàng Minh Phát/ })).toBeVisible();

    await panel.getByRole('button', { name: vi['connectors.filters.add'] }).click();
    const add = page.getByRole('dialog', { name: vi['connectors.filters.add.title'] });
    await add.getByLabel(vi['connectors.filters.add.name']).fill('Khách Bát Tràng');
    await add.getByLabel(vi['connectors.filters.add.folder']).selectOption('INBOX');
    await add.getByLabel(vi['connectors.filters.add.senders']).fill('@battrang.vn');
    await add.getByRole('button', { name: vi['connectors.filters.add.save'] }).click();
    await expect(add).toHaveCount(0);
    const row = panel.getByRole('row', { name: /Khách Bát Tràng/ });
    await expect(row).toContainText('@battrang.vn');

    // The whole mailbox: a warning, and Save waits for the box to be ticked.
    await panel.getByRole('button', { name: vi['connectors.filters.add'] }).click();
    await add.getByLabel(vi['connectors.filters.add.name']).fill('Mọi thư');
    await add.getByLabel(vi['connectors.filters.add.folder']).selectOption('[Gmail]/Tất cả thư');
    await expect(add.getByText(vi['connectors.filters.add.whole'])).toBeVisible();
    const save = add.getByRole('button', { name: vi['connectors.filters.add.save'] });
    await expect(save).toBeDisabled();
    await add.getByLabel(vi['connectors.filters.add.whole.confirm']).check();
    await expect(save).toBeEnabled();
    await add.getByLabel(vi['connectors.filters.add.senders']).fill('@minhphat.vn');
    await expect(add.getByText(vi['connectors.filters.add.whole'])).toHaveCount(0);
    await add.getByRole('button', { name: vi['connectors.cancel'] }).click();

    await row
      .getByRole('button', {
        name: fill(vi['connectors.filters.remove.label'], { title: 'Khách Bát Tràng' }),
      })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: vi['connectors.files.remove'], exact: true })
      .click();
    await expect(panel.getByRole('row', { name: /Khách Bát Tràng/ })).toHaveCount(0);
  });

  test('tab Quyền dữ liệu: chọn Gửi thư hiện ghi chú rủi ro cao; Nhân viên chỉ xem', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    await connectMailWithFilter(page);
    // On probation: a high raise for an active worker waits for a review (screen in 11b).
    const workerId = await probationWorker(page, departmentId, ownerId, 'Lan · Hộp thư');

    await page.goto(`/workers/${workerId}?tab=grants`);
    await page.getByRole('button', { name: vi['grants.add'] }).click();
    const dialog = page.getByRole('dialog', { name: vi['grants.dialog.title'] });
    await dialog
      .getByLabel(vi['grants.dialog.resource'])
      .selectOption({ label: 'Đơn hàng Minh Phát' });
    await dialog.getByLabel(vi['grants.dialog.level']).selectOption('write');
    await expect(dialog.getByLabel(vi['grants.dialog.level'])).toContainText(
      vi['grants.level.email.write'],
    );
    await expect(dialog.getByText(vi['grants.note.email.write'])).toBeVisible();
    await dialog.getByRole('button', { name: vi['grants.dialog.save'] }).click();
    await expect(dialog).toHaveCount(0);

    const group = page.getByRole('region', { name: vi['grants.group.email'], exact: true });
    await expect(group.getByText(vi['grants.note.email.write'])).toBeVisible();

    const member = await join(page, browser, departmentId, 'member', 'Đỗ Văn Nam');
    await member.page.goto(`/workers/${workerId}?tab=grants`);
    const row = member.page.getByRole('row', { name: /Đơn hàng Minh Phát/ });
    await expect(row).toContainText(vi['grants.level.email.write']);
    await expect(member.page.getByRole('combobox')).toHaveCount(0);
    await member.close();
  });

  test('thẻ duyệt gửi thư: đủ nội dung, người nhận ngoài miền có nhãn; sửa tiêu đề rồi đồng ý', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const { address, filterId } = await connectMailWithFilter(page);
    const workerId = await activeWorker(page, departmentId, ownerId, 'Lan · Hộp thư');
    await grantThroughReview(page, workerId, filterId, 'write');

    await page.goto(`/chat/${workerId}`);
    await page
      .getByLabel(vi['chat.composer.input'])
      .fill(`Gửi báo giá email:${filterId} dathang@minhphat.vn reply:1-1`);
    await page.getByRole('button', { name: vi['chat.composer.send'] }).click();

    type Item = { id: string };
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
    const article = page.getByRole('article');
    // The plan as it would leave; the quoted request above it holds the marker text too.
    const plan = article.locator('.approval-preview');
    await expect(plan.getByText(address)).toBeVisible();
    // The recipient, with its outside label (the reply line below names the address too).
    await expect(plan.getByText(/^dathang@minhphat\.vn\s*ngoài/)).toBeVisible();
    await expect(
      plan.getByText(fill(vi['approvals.email.outside'], { domain: 'gomanphu.vn' })),
    ).toBeVisible();
    await expect(plan.getByText(/Em gửi anh báo giá bình hoa men lam đợt Tết/)).toBeVisible();
    await expect(plan.getByText('Đơn hàng Minh Phát', { exact: true })).toBeVisible();
    await expect(plan.getByText(filterId)).toHaveCount(0);
    // A reply names the mail it answers (D8), never the raw "<UIDVALIDITY>-<UID>" id.
    await expect(plan.getByText(vi['approvals.field.reply_to_message_id'])).toBeVisible();
    await expect(
      plan.getByText('dathang@minhphat.vn — Đặt 20 bình hoa men lam', { exact: true }),
    ).toBeVisible();
    await expect(plan.getByText('1-1', { exact: true })).toHaveCount(0);

    await page.getByRole('button', { name: vi['approvals.decide.edit'], exact: true }).click();
    await article.getByLabel(vi['approvals.field.subject']).fill('Báo giá giá cấp 1');
    await page.getByRole('button', { name: vi['approvals.decide.approveEdited'] }).click();
    await expect
      .poll(
        async () =>
          (
            await apiCall<{ approvedPayload: { subject: string; to: string[] } | null }>(
              page,
              'GET',
              `/api/approvals/${created?.id}`,
            )
          ).approvedPayload,
        { timeout: 15_000 },
      )
      .toMatchObject({ subject: 'Báo giá giá cấp 1', to: ['dathang@minhphat.vn'] });
  });

  test('ảnh chụp 320 / 768 / 1024 / 1440: thẻ Email (chưa / đã kết nối, có bộ lọc); axe; không tràn ngang', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    await ownerCompany(page);
    const shoot = async (name: string) => {
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/connectors');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByText(vi['app.loading'])).toHaveCount(0);
        expect(await overflow(page), `${name} @${width}`).toBeLessThanOrEqual(0);
        await page.screenshot({
          path: testInfo.outputPath(`connectors-email-${name}-${width}.png`),
          fullPage: true,
        });
        if (width === 320 || width === 1440) await expectNoSeriousA11y(page, `${name} @${width}`);
      }
    };
    await shoot('empty');
    await connectMailWithFilter(page);
    await shoot('connected');
  });
});

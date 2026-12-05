import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-approval-inbox, tasks 7.2–9.2: the approval inbox, the rules tab and the web
 * chat card, end to end. The e2e server's fake model calls `demo_send` when a message
 * contains `demo:<email> [amount]` (apps/api/test/e2e-server.ts).
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const EMAILS = 'http://127.0.0.1:4310/__e2e/emails';
const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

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
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await page.request.fetch(path, {
    method,
    headers: { origin: ORIGIN },
    ...(data === undefined ? {} : { data }),
  });
  expect(res.ok(), `${method} ${path}: ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** Owner signs up and verifies, creates "Kinh doanh"; returns its id and the owner's member id. */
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

async function joinMember(owner: Page, browser: Browser, departmentId: string, name: string) {
  const email = uniqueEmail('member');
  await apiCall(owner, 'POST', '/api/invitations', {
    emails: [email],
    role: 'member',
    departmentId,
  });
  const invite = await linkTo(owner.request, email, /\/invite#token=/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(invite.pathname + invite.hash);
  await page.getByLabel(vi['signup.name']).fill(name);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: vi['invite.submit'] }).click();
  await expect(page).toHaveURL('/');
  const { members } = await apiCall<{ members: Array<{ id: string; email: string }> }>(
    owner,
    'GET',
    '/api/members',
  );
  const memberId = members.find((member) => member.email === email)?.id ?? '';
  return { page, memberId, close: () => context.close() };
}

/** A worker (manager = the Owner) moved to `status` through the API. */
async function worker(
  owner: Page,
  departmentId: string,
  name: string,
  status: 'probation' | 'active',
  testers: readonly string[],
) {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name,
    departmentId,
    templateId: 'quote-assistant',
  });
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'startProbation',
    expectedStatus: 'draft',
  });
  await apiCall(owner, 'PUT', `/api/workers/${id}/testers`, { memberIds: testers });
  if (status === 'active') {
    await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
      event: 'activate',
      expectedStatus: 'probation',
    });
  }
  return id;
}

type Item = { id: string; code: string; status: string };

/** Sends `text` in the web chat with `workerId` and waits for the Approval it creates. */
async function assign(page: Page, workerId: string, text: string, box: 'to_me' | 'mine') {
  const before = await apiCall<{ items: Item[] }>(page, 'GET', `/api/approvals?box=${box}`);
  await page.goto(`/chat/${workerId}`);
  await page.getByLabel(vi['chat.composer.input']).fill(text);
  await page.getByRole('button', { name: vi['chat.composer.send'] }).click();
  let created: Item | undefined;
  await expect
    .poll(
      async () => {
        const after = await apiCall<{ items: Item[] }>(page, 'GET', `/api/approvals?box=${box}`);
        created = after.items.find((item) => !before.items.some((old) => old.id === item.id));
        return Boolean(created);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return created as Item;
}

/** A rule "amount above 1.000.000đ → this member" on the worker. */
async function thresholdRule(owner: Page, workerId: string, memberId: string) {
  await apiCall(owner, 'POST', `/api/workers/${workerId}/approval-rules`, {
    actionKey: 'demo.send',
    condition: { kind: 'amount_gt', gtVnd: 1_000_000 },
    approver: { kind: 'member', memberId },
  });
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

const detail = (page: Page) =>
  page.getByRole('article').filter({ has: page.getByRole('heading', { level: 2 }) });
const approveButton = (page: Page) =>
  page.getByRole('button', { name: vi['approvals.decide.approve'], exact: true });
const editButton = (page: Page) =>
  page.getByRole('button', { name: vi['approvals.decide.edit'], exact: true });

test.describe('approval inbox (change 7)', () => {
  test('web chat: thẻ duyệt → số ở thanh bên → Đồng ý → "đã đồng ý"', async ({ page }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'Bình · Thử việc', 'probation', [ownerId]);
    const approval = await assign(page, id, 'Gửi báo giá demo:minhphat@gmail.com', 'to_me');

    const card = page.getByRole('article', {
      name: fill(vi['approvals.card.title'], { code: approval.code }),
    });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('minhphat@gmail.com')).toBeVisible();
    await expect(page.getByTestId('approvals-count')).toContainText('1', { timeout: 35_000 });

    await card.getByRole('button', { name: vi['approvals.decide.approve'], exact: true }).click();
    await expect(card.getByRole('status')).toContainText(/Đã đồng ý/, { timeout: 15_000 });
    await expect(card.getByRole('button', { name: vi['approvals.decide.approve'] })).toHaveCount(0);
    await expect(page.getByRole('log').getByText(/đã đồng ý\. Đã gửi \(thử\)/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId('approvals-count')).toHaveCount(0, { timeout: 35_000 });
  });

  test('hộp duyệt: chi tiết, Sửa rồi Đồng ý bản đã sửa → approvedPayload là bản sửa', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'Bình · Thử việc', 'probation', [ownerId]);

    await page.goto('/approvals');
    await expect(
      page.getByRole('heading', { name: vi['approvals.empty.to_me.title'] }),
    ).toBeVisible();

    const approval = await assign(page, id, 'Gửi báo giá demo:minhphat@gmail.com', 'to_me');
    await page.goto(`/approvals/${approval.id}`);
    const article = detail(page);
    await expect(
      article.getByText(fill(vi['approvals.detail.why.probation'], { worker: 'Bình · Thử việc' })),
    ).toBeVisible();
    await expect(article.getByText('Gửi báo giá demo:minhphat@gmail.com')).toBeVisible();
    await expect(article.getByRole('img', { name: /trên 72 giờ/ })).toBeVisible();
    await expect(article.getByText(/Không lấy lại được/)).toBeVisible();

    await editButton(page).click();
    await expect(article.getByText(vi['approvals.decide.unedited'])).toBeVisible();
    await article.getByLabel(vi['approvals.field.subject']).fill('Báo giá giá cấp 1');
    await expect(
      article.getByText(fill(vi['approvals.decide.edited'], { count: 1 })),
    ).toBeVisible();
    await page.getByRole('button', { name: vi['approvals.decide.discard'] }).click();
    await expect(article.getByText('Báo giá bình hoa men lam', { exact: true })).toBeVisible();

    await editButton(page).click();
    await article.getByLabel(vi['approvals.field.subject']).fill('Báo giá giá cấp 1');
    await page.getByRole('button', { name: vi['approvals.decide.approveEdited'] }).click();
    await expect(
      page.getByRole('status').filter({ hasText: /Bạn đã đồng ý trên web/ }),
    ).toBeVisible({
      timeout: 15_000,
    });
    const after = await apiCall<{ approvedPayload: { subject: string; to: string } }>(
      page,
      'GET',
      `/api/approvals/${approval.id}`,
    );
    expect(after.approvedPayload).toMatchObject({
      subject: 'Báo giá giá cấp 1',
      to: 'minhphat@gmail.com',
    });

    await expect
      .poll(
        async () =>
          (await apiCall<{ status: string }>(page, 'GET', `/api/approvals/${approval.id}`)).status,
        { timeout: 15_000 },
      )
      .toBe('done');
    await page.goto('/approvals?box=done');
    const row = page.getByRole('row').filter({ hasText: approval.code });
    await expect(row.getByText(vi['approvals.outcome.edited'])).toBeVisible();
  });

  test('bản sửa vượt ngưỡng → lỗi 409; hai nhóm: sau nhóm đầu không còn nút Sửa', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const lan = await joinMember(page, browser, departmentId, 'Nguyễn Thị Lan');
    const id = await worker(page, departmentId, 'An · Chính thức', 'active', [ownerId]);
    await thresholdRule(page, id, lan.memberId);

    // Under the threshold: only the manager decides; an edit over it needs Lan → 409.
    const small = await assign(page, id, 'Gửi tin demo:minhphat@gmail.com 500000', 'to_me');
    await page.goto(`/approvals/${small.id}`);
    await editButton(page).click();
    await detail(page).getByLabel(vi['approvals.field.amountVnd']).fill('2.000.000');
    await page.getByRole('button', { name: vi['approvals.decide.approveEdited'] }).click();
    await expect(page.getByRole('alert')).toContainText(vi['error.EDIT_NEEDS_OTHER_APPROVER']);
    expect(
      (await apiCall<{ status: string }>(page, 'GET', `/api/approvals/${small.id}`)).status,
    ).toBe('pending');
    // The conversation's task waits on this approval: finish it before the next one.
    await page.getByRole('button', { name: vi['approvals.decide.discard'] }).click();
    await approveButton(page).click();
    await expect
      .poll(
        async () =>
          (await apiCall<{ status: string }>(page, 'GET', `/api/approvals/${small.id}`)).status,
        { timeout: 15_000 },
      )
      .toBe('done');

    // Over the threshold: two groups. The manager approves first; Lan then has no Sửa.
    const big = await assign(page, id, 'Gửi tin demo:minhphat@gmail.com 2000000', 'to_me');
    await page.goto(`/approvals/${big.id}`);
    await approveButton(page).click();
    await expect(
      page.getByRole('status').filter({ hasText: /Đang chờ người duyệt khác/ }),
    ).toBeVisible({ timeout: 15_000 });

    await lan.page.goto(`/approvals/${big.id}`);
    await expect(approveButton(lan.page)).toBeVisible();
    await expect(editButton(lan.page)).toHaveCount(0);
    await expect(lan.page.getByTestId('approvals-count')).toContainText('1');
    await lan.close();
  });

  test('người giao việc không có quyền duyệt; Từ chối không lý do → Đã xử lý', async ({
    page,
    browser,
  }) => {
    test.setTimeout(120_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const viet = await joinMember(page, browser, departmentId, 'Hoàng Văn Việt');
    // A Nhân viên assigns work to the workers they are listed on (#119).
    const id = await worker(page, departmentId, 'An · Chính thức', 'active', [
      ownerId,
      viet.memberId,
    ]);

    const approval = await assign(viet.page, id, 'Gửi tin demo:minhphat@gmail.com', 'mine');
    await viet.page.goto(`/approvals/${approval.id}?box=mine`);
    await expect(viet.page.getByText(vi['approvals.detail.noRight'])).toBeVisible();
    await expect(approveButton(viet.page)).toHaveCount(0);
    await expect(viet.page.getByRole('status').filter({ hasText: /Đang chờ/ })).toBeVisible();

    await page.goto('/approvals');
    await expect(page.getByRole('link', { name: /Hoàng Văn Việt giao/ })).toBeVisible();
    await page.goto(`/approvals/${approval.id}`);
    await page.getByRole('button', { name: vi['approvals.decide.reject'] }).click();
    const dialog = page.getByRole('dialog', {
      name: fill(vi['approvals.reject.title'], { code: approval.code }),
    });
    await dialog.getByRole('button', { name: vi['approvals.reject.confirm'] }).click();
    await expect(dialog).toHaveCount(0);
    await page.goto('/approvals?box=done');
    const row = page.getByRole('row').filter({ hasText: approval.code });
    await expect(row.getByText(vi['approvals.outcome.rejected'])).toBeVisible();

    await viet.page.goto(`/approvals/${approval.id}?box=mine`);
    await expect(viet.page.getByRole('status').filter({ hasText: /đã từ chối/ })).toBeVisible();
    await viet.close();
  });

  test('tab Quy tắc duyệt theo vai trò; thêm quy tắc ngưỡng → câu đúng', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const viet = await joinMember(page, browser, departmentId, 'Hoàng Văn Việt');
    const probation = await worker(page, departmentId, 'Bình · Thử việc', 'probation', [ownerId]);
    const id = await worker(page, departmentId, 'An · Chính thức', 'active', [ownerId]);

    await page.goto(`/workers/${probation}?tab=rules`);
    await expect(
      page.getByText(fill(vi['rules.probation'], { worker: 'Bình · Thử việc' })),
    ).toBeVisible();

    await page.goto(`/workers/${id}`);
    await page.getByRole('tab', { name: vi['profile.tab.approvals'] }).click();
    await expect(page).toHaveURL(`/workers/${id}?tab=rules`);
    const rules = page.getByRole('list', { name: vi['rules.title'] });
    // demo.send, the two Sheets writes and email send each have a mandatory rule
    // (change 9 and change 10, approval-rules).
    await expect(rules.getByRole('listitem')).toHaveCount(4);
    await expect(rules.getByText(vi['rules.mandatory'])).toHaveCount(4);
    await expect(
      page.getByText(fill(vi['rules.probation'], { worker: 'An · Chính thức' })),
    ).toHaveCount(0);

    // The mandatory rule: narrowed conditions only, no delete button.
    await rules.getByRole('button', { name: /^Sửa: .*gửi tin thử/ }).click();
    let dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('radio')).toHaveCount(2);
    await expect(dialog.getByRole('button', { name: vi['rules.dialog.delete'] })).toHaveCount(0);
    await dialog.getByRole('button', { name: vi['common.cancel'] }).click();

    await page.getByRole('button', { name: vi['rules.add'] }).click();
    dialog = page.getByRole('dialog', {
      name: fill(vi['rules.dialog.addTitle'], { worker: 'An · Chính thức' }),
    });
    await dialog.getByRole('radio', { name: vi['rules.dialog.cond.amount_gt'] }).check();
    await dialog.getByLabel(vi['rules.dialog.cond.amount_gt.value']).fill('50.000.000');
    await dialog.getByLabel(vi['rules.dialog.approver']).selectOption('owner_admin');
    const sentence =
      'Khi An · Chính thức gửi tin thử ra ngoài với số tiền lớn hơn 50.000.000đ thì cần Owner hoặc Admin duyệt.';
    await expect(dialog.getByTestId('rule-preview')).toHaveText(sentence);
    await dialog.getByRole('button', { name: vi['rules.dialog.submitAdd'] }).click();
    await expect(dialog).toHaveCount(0);
    await expect(rules.getByText(sentence)).toBeVisible();
    await expect(rules.getByRole('listitem')).toHaveCount(5);

    // Nhân viên: read only.
    await viet.page.goto(`/workers/${id}?tab=rules`);
    const panel = viet.page.getByRole('tabpanel', { name: vi['profile.tab.approvals'] });
    await expect(panel.getByText(vi['rules.readOnly'])).toBeVisible();
    await expect(viet.page.getByRole('button', { name: vi['rules.add'] })).toHaveCount(0);
    await expect(viet.page.getByText(sentence)).toBeVisible();
    await viet.close();
  });

  test('ảnh chụp 320 / 768 / 1024 / 1440: hộp duyệt và tab quy tắc; axe; không tràn ngang', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'Bình · Thử việc', 'probation', [ownerId]);
    const approval = await assign(page, id, 'Gửi báo giá demo:minhphat@gmail.com 1500000', 'to_me');
    const pages = [
      ['inbox', '/approvals'],
      ['detail', `/approvals/${approval.id}`],
      ['rules', `/workers/${id}?tab=rules`],
    ] as const;
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [name, path] of pages) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.getByText(vi['app.loading'])).toHaveCount(0);
        expect(await overflow(page), `${name} @${width}`).toBeLessThanOrEqual(0);
        await page.screenshot({
          path: testInfo.outputPath(`approvals-${name}-${width}.png`),
          fullPage: true,
        });
        if (width === 320 || width === 1440) await expectNoSeriousA11y(page, `${name} @${width}`);
      }
    }
  });
});

import AxeBuilder from '@axe-core/playwright';
import { currentPeriod } from '@dw/db';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';
import { formatVnd } from '../src/lib/money.ts';

/**
 * Change add-payroll-ui end to end (task 5.1): the Bảng lương page for Owner, Admin, Trưởng
 * phòng and Nhân viên, time estimates, the morning-report tab, widths and axe. Tasks and cost
 * are written by the e2e server's /__e2e/payroll hook; the model and the mailer are fakes.
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const API = 'http://127.0.0.1:4310';
const EMAILS = `${API}/__e2e/emails`;
const uniqueEmail = (label: string) =>
  `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** "2026-12" of Vietnam time, and the month before it with a time inside it. */
const VN_OFFSET = 7 * 3600_000;
const thisMonth = new Date(Date.now() + VN_OFFSET).toISOString().slice(0, 7);
const lastMonthAt = (() => {
  const [year, month] = thisMonth.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 2, 15, 3));
})();
const lastMonth = new Date(lastMonthAt.getTime() + VN_OFFSET).toISOString().slice(0, 7);
const monthText = (month: string) => `${month.slice(5)}/${month.slice(0, 4)}`;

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

async function apiCall<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT',
  path: string,
  data?: unknown,
) {
  const res = await page.request.fetch(path, {
    method,
    headers: { origin: ORIGIN },
    ...(data === undefined ? {} : { data }),
  });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(400);
  return (await res.json()) as T;
}

interface Company {
  companyId: string;
  salesId: string;
  accountingId: string;
}

async function ownerCompany(page: Page): Promise<Company> {
  const email = uniqueEmail('owner');
  await page.goto('/signup');
  await page.getByLabel(vi['signup.companyName']).fill('Gốm An Phú');
  await page.getByLabel(vi['signup.name']).fill('Trần Minh Đức');
  await page.getByLabel(vi['signup.email']).fill(email);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox', { name: vi['signup.terms'] }).check();
  await page.getByRole('button', { name: vi['signup.submit'] }).click();
  await expect(page).toHaveURL('/');
  const verify = await linkTo(page, email, /verify-email/);
  await page.goto(verify.pathname + verify.search);
  await expect(page.getByText(vi['verify.success'])).toBeVisible();
  const sales = await apiCall<{ id: string }>(page, 'POST', '/api/departments', {
    name: vi['departments.suggest.sales'],
  });
  const accounting = await apiCall<{ id: string }>(page, 'POST', '/api/departments', {
    name: vi['departments.suggest.accounting'],
  });
  const me = await apiCall<{ company: { id: string } }>(page, 'GET', '/api/me');
  return { companyId: me.company.id, salesId: sales.id, accountingId: accounting.id };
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

/** A worker on probation with a monthly budget (0 = not set). */
async function worker(owner: Page, departmentId: string, name: string, budgetVnd = 0) {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name,
    departmentId,
    templateId: 'quote-assistant',
  });
  if (budgetVnd > 0) {
    const current = await apiCall<{ revision: number }>(owner, 'GET', `/api/workers/${id}`);
    await apiCall(owner, 'PATCH', `/api/workers/${id}`, {
      revision: current.revision,
      monthlyBudgetVnd: budgetVnd,
    });
  }
  await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, {
    event: 'startProbation',
    expectedStatus: 'draft',
  });
  return id;
}

async function seed(
  page: Page,
  body: {
    companyId: string;
    workerId: string | null;
    at?: Date;
    chargeVnd?: number;
    succeeded?: number;
    failed?: number;
  },
) {
  const res = await page.request.post(`${API}/__e2e/payroll`, {
    data: { ...body, at: (body.at ?? new Date()).toISOString() },
  });
  expect(res.ok(), await res.text()).toBe(true);
}

async function expectNoSeriousA11y(page: Page, label: string, include?: string) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );
  const builder = new AxeBuilder({ page });
  const results = await (include ? builder.include(include) : builder).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`),
    `axe (${label})`,
  ).toEqual([]);
}

const kpi = (page: Page, key: keyof typeof vi, values: Record<string, string | number> = {}) =>
  page.getByRole('article').filter({ hasText: fill(vi[key], values) });
const workersTable = (page: Page, month = thisMonth) =>
  page.getByRole('table', { name: fill(vi['payroll.table.workers'], { month: monthText(month) }) });

test('Owner: chi phí chung, dòng tổng khớp API, cảnh báo, lọc, đổi tháng, theo phòng ban', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const org = await ownerCompany(page);
  const lan = await join(page, browser, 'manager', org.salesId, 'Nguyễn Thị Lan');
  const huy = await worker(page, org.salesId, 'Huy Kinh Doanh', 100_000);
  const mai = await worker(page, org.salesId, 'Mai Báo Giá', 50_000);
  const thu = await worker(page, org.accountingId, 'Thu Kế Toán');
  await seed(page, { companyId: org.companyId, workerId: huy, chargeVnd: 90_000, succeeded: 8 });
  await seed(page, {
    companyId: org.companyId,
    workerId: mai,
    chargeVnd: 60_000,
    succeeded: 5,
    failed: 1,
  });
  await seed(page, { companyId: org.companyId, workerId: thu, chargeVnd: 20_000, succeeded: 4 });
  await seed(page, { companyId: org.companyId, workerId: null, chargeVnd: 5_000 });
  await seed(page, {
    companyId: org.companyId,
    workerId: huy,
    at: lastMonthAt,
    chargeVnd: 40_000,
    succeeded: 3,
  });

  await page.goto('/');
  await page.getByRole('link', { name: vi['shell.nav.payroll'] }).click();
  await expect(page).toHaveURL(/\/payroll/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(vi['payroll.title']);

  const api = await apiCall<{ totals: { chargeVnd: number; succeeded: number } }>(
    page,
    'GET',
    `/api/payroll?month=${thisMonth}`,
  );
  const table = workersTable(page);
  await expect(table.getByRole('rowheader', { name: /Chi phí chung/ })).toBeVisible();
  const total = table.locator('tfoot tr');
  await expect(total).toContainText(fill(vi['payroll.total.company'], { count: 3 }));
  await expect(total).toContainText(formatVnd(api.totals.chargeVnd));
  await expect(kpi(page, 'payroll.kpi.cost', { month: Number(thisMonth.slice(5)) })).toContainText(
    formatVnd(api.totals.chargeVnd),
  );
  await expect(table.getByRole('row').filter({ hasText: 'Mai Báo Giá' })).toContainText(
    fill(vi['payroll.row.failed'], { count: 1 }),
  );

  // Banner: Huy at 90 %, Mai out of budget; each name opens the worker's profile.
  const banner = page
    .getByText(fill(vi['payroll.banner.title'], { count: 2, month: Number(thisMonth.slice(5)) }))
    .locator('..');
  await expect(banner.getByRole('link', { name: 'Huy Kinh Doanh' })).toBeVisible();
  await expect(banner.getByRole('link', { name: 'Mai Báo Giá' })).toHaveAttribute(
    'href',
    `/workers/${mai}`,
  );

  // Budget filter "≥ 80%" keeps Huy and Mai; "hết" keeps Mai only and hides the overhead row.
  await page.getByLabel(vi['payroll.filter.budget']).selectOption('warning');
  await expect(page).toHaveURL(/budget=warning/);
  await expect(table.getByRole('row').filter({ hasText: 'Thu Kế Toán' })).toHaveCount(0);
  await expect(table.getByRole('row').filter({ hasText: 'Huy Kinh Doanh' })).toHaveCount(1);
  await page.getByLabel(vi['payroll.filter.budget']).selectOption('exhausted');
  await expect(table.getByRole('row').filter({ hasText: 'Huy Kinh Doanh' })).toHaveCount(0);
  await expect(table.getByRole('rowheader', { name: /Chi phí chung/ })).toHaveCount(0);
  await page.getByLabel(vi['payroll.filter.budget']).selectOption('all');

  // Department filter: the cards follow the department.
  await page.getByLabel(vi['payroll.filter.department']).selectOption(org.accountingId);
  await expect(page).toHaveURL(new RegExp(`department=${org.accountingId}`));
  await expect(kpi(page, 'payroll.kpi.cost', { month: Number(thisMonth.slice(5)) })).toContainText(
    formatVnd(20_000),
  );
  await expect(table.getByRole('row').filter({ hasText: 'Huy Kinh Doanh' })).toHaveCount(0);
  await page.getByLabel(vi['payroll.filter.department']).selectOption('');

  await expectNoSeriousA11y(page, 'bảng theo nhân viên số');
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await overflow(page), `${width}px`).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // Last month: the URL and the numbers change.
  await page.getByLabel(vi['payroll.month.label']).selectOption(lastMonth);
  await expect(page).toHaveURL(new RegExp(`month=${lastMonth}`));
  await expect(kpi(page, 'payroll.kpi.cost', { month: Number(lastMonth.slice(5)) })).toContainText(
    formatVnd(40_000),
  );
  await page.getByLabel(vi['payroll.month.label']).selectOption(thisMonth);

  // By department: the head, the worker count, the overhead and the company total.
  await page.getByRole('button', { name: vi['payroll.view.departments'] }).click();
  const departments = page.getByRole('table', {
    name: fill(vi['payroll.table.departments'], { month: monthText(thisMonth) }),
  });
  const sales = departments.getByRole('row').filter({ hasText: vi['departments.suggest.sales'] });
  await expect(sales).toContainText('Nguyễn Thị Lan');
  await expect(sales).toContainText(fill(vi['payroll.dept.workers'], { count: 2 }));
  await expect(sales).toContainText(fill(vi['payroll.dept.exhausted'], { count: 1 }));
  await expect(departments.locator('tfoot')).toContainText(formatVnd(api.totals.chargeVnd));
  await expectNoSeriousA11y(page, 'bảng theo phòng ban');

  await lan.close();
});

test('Trưởng phòng: chỉ phòng mình, sửa định mức; Nhân viên không thấy trang', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const org = await ownerCompany(page);
  const lan = await join(page, browser, 'manager', org.salesId, 'Nguyễn Thị Lan');
  const viet = await join(page, browser, 'member', org.salesId, 'Hoàng Văn Việt');
  const huy = await worker(page, org.salesId, 'Huy Kinh Doanh');
  const thu = await worker(page, org.accountingId, 'Thu Kế Toán');
  await seed(page, { companyId: org.companyId, workerId: huy, chargeVnd: 30_000, succeeded: 10 });
  await seed(page, { companyId: org.companyId, workerId: thu, chargeVnd: 20_000, succeeded: 4 });
  await seed(page, { companyId: org.companyId, workerId: null, chargeVnd: 5_000 });

  const manager = lan.page;
  await manager.goto('/payroll?view=departments');
  await expect(manager.getByRole('button', { name: vi['payroll.view.departments'] })).toHaveCount(
    0,
  );
  await expect(
    manager.getByText(
      fill(vi['payroll.scope'], {
        department: fill(vi['payroll.department'], { name: vi['departments.suggest.sales'] }),
      }),
    ),
  ).toBeVisible();
  const table = workersTable(manager);
  await expect(table.getByRole('row').filter({ hasText: 'Huy Kinh Doanh' })).toHaveCount(1);
  await expect(table.getByRole('row').filter({ hasText: 'Thu Kế Toán' })).toHaveCount(0);
  await expect(table.getByRole('rowheader', { name: /Chi phí chung/ })).toHaveCount(0);
  const huyRow = table.getByRole('row').filter({ hasText: 'Huy Kinh Doanh' });
  await expect(huyRow).toContainText(vi['payroll.estimate.none']);

  // Estimates: 600 is refused at the box; 12 minutes × 10 Tasks → ~2,0 giờ.
  await manager.getByRole('button', { name: vi['payroll.estimates.open'] }).click();
  const dialog = manager.getByRole('dialog', { name: vi['payroll.estimates.title'] });
  await expect(dialog.getByText('Thu Kế Toán')).toHaveCount(0);
  const box = dialog.getByLabel(/mặc định.* của Huy Kinh Doanh/);
  await box.fill('600');
  await dialog.getByRole('button', { name: vi['payroll.estimates.save'] }).click();
  await expect(dialog.getByText(vi['payroll.estimates.invalid'])).toBeVisible();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expectNoSeriousA11y(manager, 'hộp thoại định mức', '[role="dialog"]');
  await box.fill('12');
  await dialog.getByRole('button', { name: vi['payroll.estimates.save'] }).click();
  await expect(dialog).toHaveCount(0);
  await expect(huyRow).toContainText(fill(vi['payroll.row.hours'], { hours: '2,0' }));
  await expect(huyRow).toContainText(fill(vi['payroll.estimate.default'], { minutes: 12 }));

  // A Nhân viên has no menu item and no page.
  await viet.page.goto('/');
  await expect(viet.page.getByRole('link', { name: vi['shell.nav.payroll'] })).toHaveCount(0);
  await viet.page.goto('/payroll');
  await expect(viet.page.getByText(vi['notFound.title'])).toBeVisible();

  await lan.close();
  await viet.close();
});

test('tháng trống: trạng thái trống, không có bảng', async ({ page }) => {
  await ownerCompany(page);
  await page.goto('/payroll');
  await expect(
    page.getByRole('heading', {
      name: fill(vi['payroll.empty.title'], { month: monthText(thisMonth) }),
    }),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('báo cáo sáng: Admin tự bật, gửi thử giới hạn, xem trước nguyên văn, danh sách người nhận', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const org = await ownerCompany(page);
  const admin = await join(page, browser, 'admin', null, 'Phạm Thu Hà');
  const lan = await join(page, browser, 'manager', org.salesId, 'Nguyễn Thị Lan');
  const tagged = await worker(page, org.salesId, '<b>Huy</b>');
  const inPeriod = new Date(currentPeriod(new Date(), 'weekdays').start.getTime() + 3600_000);
  await seed(page, {
    companyId: org.companyId,
    workerId: tagged,
    at: inPeriod,
    chargeVnd: 12_000,
    succeeded: 3,
  });

  const a = admin.page;
  await a.goto('/payroll?tab=report');
  const enable = a.getByRole('switch', { name: vi['payroll.report.enable'] });
  await expect(enable).not.toBeChecked();
  await enable.check();
  await a.getByLabel(vi['payroll.report.time']).selectOption(String(7 * 60 + 30));
  const testSend = a.getByRole('button', { name: vi['payroll.report.test'] });
  await expect(testSend).toBeDisabled();
  await expect(a.getByText(vi['payroll.report.testUnsaved'])).toBeVisible();
  await a.getByRole('button', { name: vi['payroll.report.save'] }).click();
  await expect(a.getByText(vi['payroll.report.saved'])).toBeVisible();
  await a.reload();
  await expect(a.getByRole('switch', { name: vi['payroll.report.enable'] })).toBeChecked();
  await expect(a.getByLabel(vi['payroll.report.time'])).toHaveValue(String(7 * 60 + 30));

  // The preview shows the name as text, tags and all.
  const preview = a.getByRole('region', { name: vi['payroll.preview.title'] });
  await expect(preview).toContainText('<b>Huy</b>');
  await expect(preview.locator('b')).toHaveCount(0);
  await expect(preview).toContainText(vi['payroll.preview.email']);
  await expectNoSeriousA11y(a, 'tab báo cáo sáng');

  // Three test sends an hour; the fourth is refused with the limit sentence.
  for (let index = 0; index < 3; index += 1) {
    await testSend.click();
    await expect(a.getByText(vi['payroll.report.test.sent_email'])).toBeVisible();
  }
  await testSend.click();
  await expect(a.getByText(vi['payroll.report.test.limited'])).toBeVisible();

  // The Owner sees who gets it, with no switch for anyone else; a Trưởng phòng does not.
  await page.goto('/payroll?tab=report');
  const recipients = page.getByRole('region', { name: vi['payroll.recipients.title'] });
  await expect(recipients).toContainText('Phạm Thu Hà');
  await expect(recipients.getByRole('switch')).toHaveCount(0);
  await expect(recipients.getByRole('button')).toHaveCount(0);
  await lan.page.goto('/payroll?tab=report');
  await expect(lan.page.getByRole('switch', { name: vi['payroll.report.enable'] })).toBeVisible();
  await expect(lan.page.getByText(vi['payroll.recipients.title'])).toHaveCount(0);
  for (const width of [320, 768, 1024, 1440]) {
    await lan.page.setViewportSize({ width, height: 900 });
    expect(await overflow(lan.page), `${width}px`).toBe(0);
  }

  await admin.close();
  await lan.close();
});

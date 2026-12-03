import AxeBuilder from '@axe-core/playwright';
import { dueText, nextRunAt } from '@dw/core/schedules';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Change add-schedules, tasks 6.2–8.2: the Lịch tab, its dialog and a scheduled run in web
 * chat. The e2e server runs the runner's minute tick at a test-chosen time
 * (POST /__e2e/schedules/tick, apps/api/test/e2e-server.ts).
 */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const E2E_API = 'http://127.0.0.1:4310';
/** Must match E2E_WORKER_ANSWER in apps/api/test/e2e-server.ts. */
const ANSWER = 'Dạ, em đã nhận việc. Báo giá 100 bát cơm là 1.200.000đ.';
const MON_FRI = 0b0011111;
const INSTRUCTION =
  'Đọc bảng "Đơn đặt hàng", liệt kê đại lý chưa đặt hàng tuần này và soạn tin nhắc cho từng đại lý.';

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
      const res = await request.get(`${E2E_API}/__e2e/emails?to=${encodeURIComponent(to)}`);
      const emails = (await res.json()) as Array<{ text: string }>;
      const text = [...emails].reverse().find((email) => pattern.test(email.text))?.text ?? '';
      found = text.match(/https?:\/\/\S+/g)?.find((url) => pattern.test(url)) ?? '';
      return found !== '';
    })
    .toBe(true);
  return new URL(found);
}

async function send(
  page: Page,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  data?: unknown,
) {
  return page.request.fetch(path, {
    method,
    headers: { origin: ORIGIN },
    ...(data === undefined ? {} : { data }),
  });
}

async function apiCall<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  data?: unknown,
): Promise<T> {
  const res = await send(page, method, path, data);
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
  return { page, close: () => context.close() };
}

type Status = 'draft' | 'probation' | 'active' | 'suspended';

/** A worker (manager = the Owner) moved to `status` through the API. */
async function worker(
  owner: Page,
  departmentId: string,
  name: string,
  status: Status,
  ownerId: string,
) {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name,
    departmentId,
    templateId: 'quote-assistant',
  });
  const move = (event: string, expectedStatus: Status) =>
    apiCall(owner, 'POST', `/api/workers/${id}/transitions`, { event, expectedStatus });
  if (status === 'draft') return id;
  await move('startProbation', 'draft');
  await apiCall(owner, 'PUT', `/api/workers/${id}/testers`, { memberIds: [ownerId] });
  if (status === 'probation') return id;
  await move('activate', 'probation');
  if (status === 'suspended') await move('suspend', 'active');
  return id;
}

const body = (patch: Record<string, unknown> = {}) => ({
  repeat: 'weekly',
  weekdays: MON_FRI,
  monthDay: null,
  minuteOfDay: 480,
  instruction: INSTRUCTION,
  destination: 'web',
  chatGroupId: null,
  ...patch,
});

async function addSchedule(page: Page, workerId: string, patch: Record<string, unknown> = {}) {
  return apiCall<{ id: string }>(page, 'POST', `/api/workers/${workerId}/schedules`, body(patch));
}

/** Waits for running animations (the dialog fades in) before a screenshot or axe. */
const settle = (page: Page) =>
  page.evaluate(() =>
    Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => null))),
  );

async function expectNoSeriousA11y(page: Page, label: string) {
  await settle(page);
  const results = await new AxeBuilder({ page }).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === 'serious' || violation.impact === 'critical',
  );
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`),
    `axe (${label})`,
  ).toEqual([]);
}

const schedulesPanel = (page: Page) =>
  page.getByRole('tabpanel', { name: vi['profile.tab.schedules'] });
const scheduleList = (page: Page) => page.getByRole('list', { name: vi['schedules.title'] });

test.describe('schedules (change 8)', () => {
  test('tab Lịch theo vai trò và trạng thái worker', async ({ page, browser }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const viet = await joinMember(page, browser, departmentId, 'Hoàng Văn Việt');
    const draft = await worker(page, departmentId, 'An', 'draft', ownerId);
    const probation = await worker(page, departmentId, 'Bình', 'probation', ownerId);
    const paused = await worker(page, departmentId, 'Chi', 'active', ownerId);
    await addSchedule(page, paused);
    await apiCall(page, 'POST', `/api/workers/${paused}/transitions`, {
      event: 'suspend',
      expectedStatus: 'active',
    });

    // Nháp: the empty state, and a note that schedules start on probation.
    await page.goto(`/workers/${draft}`);
    await page.getByRole('tab', { name: vi['profile.tab.schedules'] }).click();
    await expect(page).toHaveURL(`/workers/${draft}?tab=schedules`);
    const panel = schedulesPanel(page);
    await expect(
      panel.getByText(fill(vi['schedules.state.draft.title'], { worker: 'An' })),
    ).toBeVisible();
    await expect(panel.getByRole('heading', { name: vi['schedules.empty.title'] })).toBeVisible();
    await expect(panel.getByRole('button', { name: vi['schedules.empty.add'] })).toBeVisible();
    await expect(panel.getByText(fill(vi['schedules.runs.draft'], { worker: 'An' }))).toBeVisible();

    // Thử việc: web chat only, in the callout and in the dialog.
    await page.goto(`/workers/${probation}?tab=schedules`);
    await expect(page.getByText(vi['schedules.state.probation.title'])).toBeVisible();
    await page.getByRole('button', { name: vi['schedules.empty.add'] }).click();
    const dialog = page.getByRole('dialog');
    await expect(
      dialog.getByLabel(vi['schedules.dialog.destination']).locator('option'),
    ).toHaveText([vi['schedules.dialog.dest.web']]);
    await dialog.getByRole('button', { name: vi['common.cancel'] }).click();

    // Tạm nghỉ: every schedule stops; the switch stays for later.
    await page.goto(`/workers/${paused}?tab=schedules`);
    await expect(
      page.getByText(fill(vi['schedules.state.suspended.title'], { worker: 'Chi' })),
    ).toBeVisible();
    await expect(scheduleList(page).getByRole('switch')).toBeChecked();
    await expect(scheduleList(page).getByText(/^Lần tới/)).toHaveCount(0);

    // Nhân viên: read only — no switch, no Sửa, no Thêm lịch.
    await viet.page.goto(`/workers/${paused}?tab=schedules`);
    const readOnly = schedulesPanel(viet.page);
    await expect(readOnly.getByText(vi['schedules.readOnly'])).toBeVisible();
    await expect(readOnly.getByText(INSTRUCTION)).toBeVisible();
    await expect(readOnly.getByText(vi['schedules.on'], { exact: true })).toBeVisible();
    await expect(readOnly.getByRole('switch')).toHaveCount(0);
    await expect(readOnly.getByRole('button', { name: /^Sửa/ })).toHaveCount(0);
    await viet.page.goto(`/workers/${draft}?tab=schedules`);
    await expect(
      schedulesPanel(viet.page).getByText(fill(vi['schedules.empty.member'], { worker: 'An' })),
    ).toBeVisible();
    await viet.close();
  });

  test('thêm lịch Thứ 2–6 08:00 → câu và lần chạy tới đúng; bật / tắt; lịch thứ 11 báo lỗi', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'An', 'active', ownerId);

    await page.goto(`/workers/${id}?tab=schedules`);
    await page.getByRole('button', { name: vi['schedules.empty.add'] }).click();
    const dialog = page.getByRole('dialog', {
      name: fill(vi['schedules.dialog.addTitle'], { worker: 'An' }),
    });
    await dialog.getByRole('radio', { name: vi['schedules.dialog.repeat.daily'] }).check();
    await dialog.getByRole('radio', { name: vi['schedules.dialog.repeat.weekly'] }).check();
    for (const day of ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6']) {
      await expect(dialog.getByRole('checkbox', { name: day })).toBeChecked();
    }
    await expect(dialog.getByRole('checkbox', { name: 'Thứ 7' })).not.toBeChecked();
    await dialog
      .getByLabel(vi['schedules.dialog.time'], { exact: true })
      .selectOption({ label: '08:00' });

    // Empty instruction → field error, nothing saved.
    await dialog.getByRole('button', { name: vi['schedules.dialog.submitAdd'] }).click();
    await expect(dialog.getByText(vi['schedules.dialog.instructionRequired'])).toBeVisible();
    await dialog
      .getByLabel(fill(vi['schedules.dialog.instruction'], { worker: 'An' }))
      .fill(INSTRUCTION);

    const first = dueText(
      nextRunAt(
        { repeat: 'weekly', weekdays: MON_FRI, monthDay: null, minuteOfDay: 480 },
        new Date(),
      ),
    );
    await expect(dialog.getByTestId('schedule-preview')).toHaveText(
      `Thứ 2 – Thứ 6 lúc 08:00 (giờ Việt Nam), An làm việc này rồi gửi kết quả tới web chat của bạn. Lần đầu: ${first}.`,
    );
    await dialog.getByRole('button', { name: vi['schedules.dialog.submitAdd'] }).click();
    await expect(dialog).toHaveCount(0);

    const row = scheduleList(page).getByRole('listitem');
    await expect(row).toHaveCount(1);
    await expect(row.getByText('08:00', { exact: true })).toBeVisible();
    await expect(row.getByText('Thứ 2 – Thứ 6', { exact: true })).toBeVisible();
    await expect(row.getByText(fill(vi['schedules.next'], { time: first }))).toBeVisible();
    await expect(
      row.getByText(fill(vi['schedules.owner'], { name: 'Trần Minh Đức' })),
    ).toBeVisible();

    // Tắt: no next run; bật lại: the next run comes back.
    const toggle = row.getByRole('switch', {
      name: fill(vi['schedules.switch'], { label: '08:00, Thứ 2 – Thứ 6' }),
    });
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();
    await expect(row.getByText(/^Lần tới/)).toHaveCount(0);
    await toggle.check();
    await expect(row.getByText(fill(vi['schedules.next'], { time: first }))).toBeVisible();

    // Up to 10: the dialog is open at 9 when someone else adds the 10th → the 11th is refused.
    for (let i = 0; i < 8; i++) await addSchedule(page, id, { minuteOfDay: 540 + i * 15 });
    await page.reload();
    await expect(scheduleList(page).getByRole('listitem')).toHaveCount(9);
    await page.getByRole('button', { name: vi['schedules.add'], exact: true }).click();
    await addSchedule(page, id, { repeat: 'daily', weekdays: null });
    const late = page.getByRole('dialog');
    await late
      .getByLabel(fill(vi['schedules.dialog.instruction'], { worker: 'An' }))
      .fill('Lịch thứ mười một');
    await late.getByRole('button', { name: vi['schedules.dialog.submitAdd'] }).click();
    await expect(late.getByRole('alert')).toHaveText(vi['error.SCHEDULE_LIMIT']);
    await late.getByRole('button', { name: vi['common.cancel'] }).click();
    await page.reload();
    await expect(scheduleList(page).getByRole('listitem')).toHaveCount(10);
    await expect(page.getByRole('button', { name: vi['schedules.add'], exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByText(fill(vi['schedules.limit'], { limit: 10 }))).toBeVisible();

    // Xoá lịch from the dialog.
    await scheduleList(page).getByRole('button', { name: /^Sửa/ }).first().click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: vi['schedules.dialog.delete'] })
      .click();
    await expect(scheduleList(page).getByRole('listitem')).toHaveCount(9);
  });

  test('tới giờ (đồng hồ giả) → web chat có nhãn "Việc theo lịch" và câu trả lời; lần chạy Xong', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'An', 'active', ownerId);
    const created = await addSchedule(page, id);
    const { schedules } = await apiCall<{ schedules: Array<{ id: string; nextRunAt: string }> }>(
      page,
      'GET',
      `/api/workers/${id}/schedules`,
    );
    const due = schedules.find((schedule) => schedule.id === created.id)?.nextRunAt ?? '';
    const tick = await page.request.post(`${E2E_API}/__e2e/schedules/tick`, { data: { at: due } });
    expect(tick.ok()).toBe(true);

    await page.goto(`/chat/${id}`);
    const log = page.getByRole('log');
    const label = log.getByRole('note').filter({
      hasText: fill(vi['chat.schedule.label'], { label: '08:00, Thứ 2 – Thứ 6' }),
    });
    await expect(label).toBeVisible();
    await expect(label.getByText(INSTRUCTION)).toBeVisible();
    await expect(log.getByText(ANSWER)).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: testInfo.outputPath('schedules-chat-1280.png') });
    await expectNoSeriousA11y(page, 'chat');

    await page.goto(`/workers/${id}?tab=schedules`);
    const runs = page.getByRole('list', { name: vi['schedules.runs.title'] });
    await expect(runs.getByRole('listitem')).toHaveCount(1);
    await expect(runs.getByText(vi['schedules.run.succeeded'], { exact: true })).toBeVisible();
  });

  test('ảnh chụp 320 / 768 / 1024 / 1440: tab Lịch và hộp thoại; axe; không tràn ngang', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const { departmentId, ownerId } = await ownerCompany(page);
    const id = await worker(page, departmentId, 'An', 'active', ownerId);
    await addSchedule(page, id);
    await addSchedule(page, id, {
      weekdays: 0b0010000,
      minuteOfDay: 990,
      instruction: 'Tổng hợp câu hỏi về tồn kho trong tuần.',
    });
    const monthly = await addSchedule(page, id, {
      repeat: 'monthly',
      weekdays: null,
      monthDay: 1,
      minuteOfDay: 540,
      instruction: 'Soạn tin gửi đại lý bảng giá tháng mới từ bảng "Giá bán".',
    });
    await apiCall(page, 'PATCH', `/api/workers/${id}/schedules/${monthly.id}`, { enabled: false });

    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/workers/${id}?tab=schedules`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByText(vi['app.loading'])).toHaveCount(0);
      await expect(scheduleList(page).getByRole('listitem')).toHaveCount(3);
      expect(await overflow(page), `tab @${width}`).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: testInfo.outputPath(`schedules-tab-${width}.png`),
        fullPage: true,
      });
      if (width === 320 || width === 1440) await expectNoSeriousA11y(page, `tab @${width}`);

      await page.getByRole('button', { name: vi['schedules.add'], exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog
        .getByLabel(fill(vi['schedules.dialog.instruction'], { worker: 'An' }))
        .fill(INSTRUCTION);
      await expect(dialog.getByTestId('schedule-preview')).toBeVisible();
      expect(await overflow(page), `dialog @${width}`).toBeLessThanOrEqual(0);
      await settle(page);
      await page.screenshot({ path: testInfo.outputPath(`schedules-dialog-${width}.png`) });
      if (width === 320 || width === 1440) await expectNoSeriousA11y(page, `dialog @${width}`);
      await dialog.getByRole('button', { name: vi['common.cancel'] }).click();
    }
  });
});

import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/** Change 5b end to end (task 4.2): web chat screens with the e2e server's fake model. */

const PASSWORD = 'gom an phu bat trang';
const ORIGIN = 'http://localhost:4173';
const EMAILS = 'http://127.0.0.1:4310/__e2e/emails';
/** Must match E2E_WORKER_ANSWER in apps/api/test/e2e-server.ts. */
const ANSWER = 'Dạ, em đã nhận việc. Báo giá 100 bát cơm là 1.200.000đ.';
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

/** JSON call as the page's signed-in user (same cookies, trusted Origin). */
async function apiCall<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT',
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

/** Owner signs up and verifies (trial credit), creates "Kinh doanh"; returns its id. */
async function ownerCompany(page: Page): Promise<string> {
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
  return created.id;
}

/** Invites a Nhân viên by API who joins in a new browser context. */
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

type Status = 'draft' | 'probation' | 'active' | 'suspended';

/** A worker moved to `status` through the API as Owner. */
async function worker(owner: Page, departmentId: string, name: string, status: Status) {
  const { id } = await apiCall<{ id: string }>(owner, 'POST', '/api/workers', {
    name,
    departmentId,
    templateId: 'quote-assistant',
  });
  const steps: Array<[string, string]> = [];
  if (status !== 'draft') steps.push(['startProbation', 'draft']);
  if (status === 'active' || status === 'suspended') steps.push(['activate', 'probation']);
  if (status === 'suspended') steps.push(['suspend', 'active']);
  for (const [event, expectedStatus] of steps) {
    await apiCall(owner, 'POST', `/api/workers/${id}/transitions`, { event, expectedStatus });
  }
  return id;
}

const log = (page: Page) => page.getByRole('log', { name: vi['chat.log.label'] });
const box = (page: Page) => page.getByLabel(vi['chat.composer.input']);
const sendButton = (page: Page) => page.getByRole('button', { name: vi['chat.composer.send'] });
const working = (page: Page, name: string) =>
  page.getByRole('status').filter({ hasText: fill(vi['chat.working'], { name }) });

async function expectNoSeriousA11y(page: Page, label: string) {
  // Measure colours after enter animations (a dialog fading in is not a contrast issue).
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

test.describe('web chat (change 5b)', () => {
  test('gửi tin → "đang làm…" → câu trả lời; Enter / Shift+Enter; 4.000 ký tự; HTML là chữ', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const departmentId = await ownerCompany(page);
    const workerId = await worker(page, departmentId, 'An · Báo giá', 'active');

    // From the menu: /chat opens the first worker on a wide screen.
    await page.goto('/');
    await page
      .getByRole('navigation', { name: vi['shell.nav.label'] })
      .getByRole('link', { name: vi['shell.nav.chat'] })
      .click();
    await expect(page).toHaveURL(`/chat/${workerId}`);
    await expect(page.getByRole('heading', { level: 2, name: /An · Báo giá/ })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: fill(vi['chat.hello.title'], { name: 'An' }) }),
    ).toBeVisible();

    // Shift+Enter adds a line, Enter sends.
    await box(page).fill('Báo giá 100 bát cơm');
    await box(page).press('Shift+Enter');
    await box(page).pressSequentially('giao trước Tết');
    await expect(box(page)).toHaveValue('Báo giá 100 bát cơm\ngiao trước Tết');
    await box(page).press('Enter');
    await expect(box(page)).toHaveValue('');
    await expect(log(page).getByText('giao trước Tết')).toBeVisible();
    await expect(working(page, 'An')).toBeVisible();
    await expect(log(page).getByText(ANSWER)).toBeVisible();
    await expect(working(page, 'An')).toHaveCount(0);
    // The answer appears once even though it came by WebSocket and by the catch-up read.
    await expect(log(page).getByText(ANSWER)).toHaveCount(1);

    // More than 4.000 characters: Send is off, the count warns.
    await box(page).fill('a'.repeat(4001));
    await expect(sendButton(page)).toBeDisabled();
    await expect(page.getByText('4.001 / 4.000')).toBeVisible();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Tin dài hơn 4.000 ký tự' }),
    ).toBeVisible();
    await box(page).press('Enter');
    await expect(box(page)).toHaveValue('a'.repeat(4001));

    // HTML in a message is shown as text and never runs.
    const html = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
    await box(page).fill(html);
    await box(page).press('Enter');
    await expect(log(page).getByText(html)).toBeVisible();
    expect(await log(page).locator('img, script').count()).toBe(0);
    expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();

    // Reload: the history comes back from the server, in order, once.
    await page.reload();
    await expect(log(page).getByText(ANSWER).first()).toBeVisible();
    const bubbles = await log(page).locator('.chat-bubble').allInnerTexts();
    expect(bubbles[0]).toContain('Báo giá 100 bát cơm');
    expect(bubbles[1]).toBe(ANSWER);
  });

  test('mất mạng ngắn: dải "Mất kết nối" tự hết, tin chờ mạng được gửi (review #62)', async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const departmentId = await ownerCompany(page);
    const workerId = await worker(page, departmentId, 'Gia · Báo giá', 'active');
    await page.goto(`/chat/${workerId}`);
    await expect(
      page.getByRole('heading', { name: fill(vi['chat.hello.title'], { name: 'Gia' }) }),
    ).toBeVisible();
    const strip = page.getByRole('status').filter({ hasText: vi['chat.strip.offline'] });

    // Offline does not close the open WebSocket: the strip must still clear when back online.
    await context.setOffline(true);
    await expect(strip).toBeVisible();
    await box(page).fill('Gửi khi có mạng');
    await box(page).press('Enter');
    await expect(log(page).getByText(vi['chat.message.queued'])).toBeVisible();

    await context.setOffline(false);
    await expect(strip).toHaveCount(0);
    await expect(log(page).getByText(vi['chat.message.queued'])).toHaveCount(0);
    await expect(log(page).getByText(ANSWER)).toBeVisible();
    await expect(log(page).getByText('Gửi khi có mạng')).toHaveCount(1);
  });

  test('nút Trò chuyện và gợi ý thử việc theo vai trò', async ({ page, browser }) => {
    test.setTimeout(90_000);
    const departmentId = await ownerCompany(page);
    const member = await joinMember(page, browser, departmentId, 'Hoàng Văn Việt');
    const probation = await worker(page, departmentId, 'Bình · Thử việc', 'probation');
    const draft = await worker(page, departmentId, 'Chi · Nháp', 'draft');
    // Not assigned to any worker yet: the empty state points to the org chart.
    await member.page.goto('/chat');
    await expect(member.page.getByRole('heading', { name: vi['chat.nobody.title'] })).toBeVisible();
    await expect(member.page.getByRole('link', { name: vi['chat.nobody.link'] })).toBeVisible();
    await apiCall(page, 'PUT', `/api/workers/${probation}/testers`, {
      memberIds: [member.memberId],
    });
    const chatButton = (p: Page) =>
      p.getByRole('main').getByRole('link', { name: vi['worker.profile.chat'], exact: true });

    // Owner not on the tester list: no button, and a hint on /chat with a link to the profile.
    await page.goto(`/workers/${probation}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Bình · Thử việc' })).toBeVisible();
    await expect(chatButton(page)).toHaveCount(0);
    await page.goto(`/workers/${draft}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Chi · Nháp' })).toBeVisible();
    await expect(chatButton(page)).toHaveCount(0);
    await page.goto('/chat');
    const hint = page.getByText(fill(vi['chat.roster.hint'], { name: 'Bình · Thử việc' }));
    await expect(hint).toBeVisible();
    await page.getByRole('link', { name: vi['chat.roster.hintLink'] }).click();
    await expect(page).toHaveURL(`/workers/${probation}`);

    // The tester: a button to /chat/<id>, the probation strip, and no hint.
    const m = member.page;
    await m.goto(`/workers/${probation}`);
    await chatButton(m).click();
    await expect(m).toHaveURL(`/chat/${probation}`);
    await expect(m.getByText(vi['chat.strip.probation.title'])).toBeVisible();
    await expect(m.getByRole('link', { name: vi['chat.roster.hintLink'] })).toHaveCount(0);
    await member.close();
  });

  test('câu báo Tạm nghỉ (vàng) khác tin worker; Cuộc trò chuyện mới; trợ năng; 4 kích thước', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const departmentId = await ownerCompany(page);
    const workerId = await worker(page, departmentId, 'Dung · Chăm sóc đại lý', 'active');

    await page.goto(`/chat/${workerId}`);
    await expect(
      page.getByRole('heading', { name: fill(vi['chat.hello.title'], { name: 'Dung' }) }),
    ).toBeVisible();
    await box(page).fill('Soạn tin nhắc đại lý');
    await box(page).press('Enter');
    await expect(log(page).getByText(ANSWER)).toBeVisible();

    // The worker is suspended: the next message gets a fixed "warn" notice, no answer.
    await apiCall(page, 'POST', `/api/workers/${workerId}/transitions`, {
      event: 'suspend',
      expectedStatus: 'active',
    });
    await box(page).fill('Đại lý Minh Long hỏi lịch giao');
    await box(page).press('Enter');
    const notice = log(page).getByRole('note');
    await expect(notice).toContainText('đang tạm nghỉ, chưa nhận việc mới.');
    await expect(notice).toHaveAttribute('data-kind', 'warn');
    const answer = log(page).locator('.chat-msg[data-role="worker"]');
    await expect(answer).toHaveCount(1);
    const background = (locator: typeof notice) =>
      locator.evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(await background(notice)).not.toBe(await background(answer.locator('.chat-bubble')));
    expect(await notice.evaluate((element) => getComputedStyle(element).alignSelf)).toBe('center');

    // Accessibility: the conversation with all three kinds of message, the roster, the dialog.
    await expectNoSeriousA11y(page, 'conversation');
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/chat');
    await expect(page.getByRole('list', { name: vi['chat.roster.label'] })).toBeVisible();
    await expectNoSeriousA11y(page, 'roster');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/chat/${workerId}`);
    await expect(log(page).getByText(ANSWER)).toBeVisible();
    await page.getByRole('button', { name: vi['chat.new'] }).click();
    const dialog = page.getByRole('dialog', { name: vi['chat.newDialog.title'] });
    await expect(dialog).toBeVisible();
    await expectNoSeriousA11y(page, 'dialog');

    // Confirm: an empty conversation, the old messages are gone.
    await dialog.getByRole('button', { name: vi['chat.newDialog.confirm'] }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: fill(vi['chat.hello.title'], { name: 'Dung' }) }),
    ).toBeVisible();
    await expect(log(page).getByText(ANSWER)).toHaveCount(0);

    // Screenshots at four widths, no horizontal overflow; narrow shows one pane at a time.
    await box(page).fill('Tin để chụp ảnh');
    await box(page).press('Enter');
    await expect(log(page).getByRole('note')).toBeVisible();
    for (const width of [320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/chat/${workerId}`);
      await expect(log(page).getByText('Tin để chụp ảnh')).toBeVisible();
      const backLink = page.getByRole('link', { name: vi['chat.back'] });
      if (width < 900) {
        await expect(backLink).toBeVisible();
        await expect(page.getByRole('list', { name: vi['chat.roster.label'] })).toBeHidden();
      } else {
        await expect(backLink).toBeHidden();
        await expect(page.getByRole('list', { name: vi['chat.roster.label'] })).toBeVisible();
      }
      expect(await overflow(page), `overflow at ${width}px`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: testInfo.outputPath(`chat-${width}.png`) });
    }
    await page.setViewportSize({ width: 320, height: 800 });
    await page.getByRole('link', { name: vi['chat.back'] }).click();
    await expect(page).toHaveURL('/chat');
    await expect(page.getByRole('list', { name: vi['chat.roster.label'] })).toBeVisible();
    expect(await overflow(page), 'overflow on the narrow list').toBeLessThanOrEqual(0);
  });
});

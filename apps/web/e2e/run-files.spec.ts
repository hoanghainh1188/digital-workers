import { expect, type Page, test } from '@playwright/test';
import { vi } from '../src/i18n/vi.ts';

/**
 * Download links of script outputs sent in chat (change add-skill-scripts D8, PR #114 review):
 * opened while signed out → sign in → back on the link, never a raw JSON error.
 */

const PASSWORD = 'gom an phu bat trang';
const RUN = '0b8f3a52-6c1e-4f0a-9d7e-2a1f3c4b5d6e';
const FILE = '7c2d9e41-3b5a-4c6d-8e7f-1a2b3c4d5e6f';
const uniqueEmail = () => `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

async function signUpThenOut(page: Page): Promise<string> {
  const email = uniqueEmail();
  await page.goto('/signup');
  await page.getByLabel(vi['signup.companyName']).fill('Gốm An Phú');
  await page.getByLabel(vi['signup.name']).fill('Nguyễn An');
  await page.getByLabel(vi['signup.email']).fill(email);
  await page.getByLabel(vi['signup.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('checkbox', { name: vi['signup.terms'] }).check();
  await page.getByRole('button', { name: vi['signup.submit'] }).click();
  await expect(page).toHaveURL('/');
  await page.getByRole('button', { name: vi['shell.signOut'] }).click();
  await expect(page).toHaveURL('/login');
  return email;
}

async function signIn(page: Page, email: string) {
  await page.getByLabel(vi['login.email']).fill(email);
  await page.getByLabel(vi['login.password'], { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: vi['login.submit'] }).click();
}

test('signed out → sign in → back on the link, and the file downloads', async ({ page }) => {
  const email = await signUpThenOut(page);
  await page.route(`**/api/skill-runs/${RUN}/files/${FILE}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/csv',
      headers: {
        'content-disposition': `attachment; filename="phieu.csv"; filename*=UTF-8''phi%E1%BA%BFu.csv`,
      },
      body: 'a,b\n1,2\n',
    }),
  );
  await page.goto(`/files/${RUN}/${FILE}`);
  await expect(page).toHaveURL(/\/login\?redirect=/);
  const download = page.waitForEvent('download');
  await signIn(page, email);
  await expect(page).toHaveURL(`/files/${RUN}/${FILE}`);
  expect((await download).suggestedFilename()).toBe('phiếu.csv');
  await expect(page.getByText('Đã tải xong phiếu.csv.')).toBeVisible();
});

test('a file the user may not see, and an expired file, get Vietnamese messages', async ({
  page,
}) => {
  const email = await signUpThenOut(page);
  await signIn(page, email);
  await expect(page).toHaveURL('/');
  // No such run in this company: the API answers 404.
  await page.goto(`/files/${RUN}/${FILE}`);
  await expect(page.getByRole('alert').filter({ hasText: vi['files.notFound'] })).toBeVisible();
  await page.route(`**/api/skill-runs/${RUN}/files/${FILE}`, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'file_expired', message: 'x' } }),
    }),
  );
  await page.reload();
  await expect(page.getByRole('alert').filter({ hasText: vi['files.expired'] })).toBeVisible();
});

test('a redirect to another site is ignored after sign-in', async ({ page }) => {
  const email = await signUpThenOut(page);
  await page.goto('/login?redirect=%2F%2Fevil.example%2Fx');
  await signIn(page, email);
  await expect(page).toHaveURL('/');
});

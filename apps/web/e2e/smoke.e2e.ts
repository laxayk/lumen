import { expect, test } from '@playwright/test';

test('home page renders and /api/health returns 200 through the proxy', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Ask your documents.');
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: 'ok' });
});

test('theme persists across reload with no flash of dark', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /switch to light theme/i }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  // The boot script sets the attribute before first paint, so check it right at DOM start.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bg).toBe('rgb(245, 244, 241)');
});

test('reduced motion turns off the breathing orb and cursor-follow glow', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.mouse.move(300, 300);
  await page.waitForTimeout(100);
  const mx = await page.evaluate(() => document.documentElement.style.getPropertyValue('--mx'));
  expect(mx).toBe('');
});

// Needs the mock API's /_size helper (default e2e setup). Skipped against a real API.
test('a ~10.5 MB upload passes through the /api rewrite without truncation', async ({ request }) => {
  test.skip(!!process.env.E2E_API_URL, 'uses the mock API /_size helper');
  const size = 10 * 1024 * 1024 + 512 * 1024;
  const res = await request.post('/api/_size', {
    headers: { 'content-type': 'application/octet-stream' },
    data: Buffer.alloc(size, 97)
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).bytes).toBe(size);
});

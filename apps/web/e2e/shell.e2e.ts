import { expect, test, type Page } from '@playwright/test';
import { uploadReady } from './helpers';

async function signup(page: Page, path = '/signup') {
  await page.goto(path);
  await page.getByLabel('Email').fill(`shell${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app/);
}

test.use({ viewport: { width: 1440, height: 900 } });

test('panel collapses and expands via topbar icon, rail icon and the ] key; state persists', async ({
  page
}) => {
  await signup(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-panel', 'open');

  await page.getByRole('button', { name: 'Show or hide sources panel' }).click();
  await expect(html).toHaveAttribute('data-panel', 'collapsed');
  await page.getByRole('button', { name: 'Open sources panel' }).click();
  await expect(html).toHaveAttribute('data-panel', 'open');

  await page.locator('body').press(']');
  await expect(html).toHaveAttribute('data-panel', 'collapsed');
  await page.reload();
  await expect(html).toHaveAttribute('data-panel', 'collapsed');
  await page.locator('body').press(']');
  await expect(html).toHaveAttribute('data-panel', 'open');
});

test('] does not toggle while typing', async ({ page }) => {
  await signup(page);
  await uploadReady(page, ['Employment_Agreement.pdf']);
  const html = page.locator('html');
  // composer is only enabled with documents
  await page.getByLabel('Ask a question about your documents').focus();
  await page.keyboard.type(']');
  await expect(html).toHaveAttribute('data-panel', 'open');
});

test('narrow viewport starts collapsed; clicking a citation reopens with that passage lit', async ({
  page
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await signup(page);
  await uploadReady(page, ['Employment_Agreement.pdf']);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-panel', 'collapsed');
  await page.getByLabel('Ask a question about your documents').fill('What is the notice period?');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Show source 2' }).first()).toBeVisible();
  await expect(html).toHaveAttribute('data-panel', 'collapsed');
  await page.getByRole('button', { name: 'Show source 2' }).first().click();
  await expect(html).toHaveAttribute('data-panel', 'open');
  await expect(page.locator('[data-source-n="2"]')).toHaveClass(/active/);
  await expect(page.locator('[data-source-n="1"]')).toHaveClass(/dim/);
});

test('the "Only you can see this" pill stays on one line inside its border, even when the topbar is tight', async ({
  page
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await signup(page);
  const pill = page.locator('.topbar .badge', { hasText: 'Only you can see this' });
  await expect(pill).toBeVisible();
  const box = await pill.boundingBox();
  expect(box!.height).toBeLessThanOrEqual(24); // 20px pill: a wrapped second line would make the text taller than the border
  const textHeight = await pill
    .locator('span.desktop-only')
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(textHeight).toBeLessThanOrEqual(box!.height);
  await page.screenshot({
    path: 'test-results/topbar-1000.png',
    clip: { x: 0, y: 0, width: 1000, height: 70 }
  });
});

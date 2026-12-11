import { expect, test } from '@playwright/test';
import { signupFresh, uploadReady } from './helpers';

test.use({ viewport: { width: 390, height: 844 } });

test('phone: three tabs, one pane at a time; a citation jumps to Sources with the passage lit', async ({
  page
}) => {
  await signupFresh(page, 'mob');
  const tabs = page.getByRole('navigation', { name: 'Sections' });
  await expect(tabs.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.sources')).toBeHidden();

  await tabs.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.center')).toBeHidden();
  await uploadReady(page, ['Employment_Agreement.pdf']);

  await tabs.getByRole('button', { name: 'Chat' }).click();
  await page.getByLabel('Ask a question about your documents').fill('What is the notice period?');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Show source 2' }).first().click();
  await expect(tabs.getByRole('button', { name: 'Sources' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-source-n="2"]')).toHaveClass(/active/);
  // no horizontal scrolling on a phone
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

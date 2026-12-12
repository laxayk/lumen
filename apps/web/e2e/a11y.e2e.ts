import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { card, signupFresh, uploadReady } from './helpers';

/** Fails on serious or critical WCAG A/AA violations and prints what and where. */
async function scan(page: Page, label: string) {
  // Next sets the <title> a moment after a client-side navigation; scanning in that gap reports a
  // false "document-title" violation (seen once in CI). Wait for a real title first.
  await page.waitForFunction(() => document.title.trim().length > 0);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const summary = bad.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.nodes
        .map((n) => n.target.join(' '))
        .slice(0, 4)
        .join(' | ')}`
  );
  expect(summary, `${label}: accessibility violations`).toEqual([]);
}

const setTheme = (page: Page, theme: 'dark' | 'light') =>
  page.addInitScript((t) => localStorage.setItem('lumen-theme', t), theme);

for (const theme of ['dark', 'light'] as const) {
  test.describe(`axe, ${theme} theme`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('public pages', async ({ page }) => {
      await setTheme(page, theme);
      for (const path of ['/', '/signup', '/login']) {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await scan(page, path);
      }
    });

    test('app: empty, library, answers, refusal, summary and dialogs', async ({ page }) => {
      await setTheme(page, theme);
      await signupFresh(page, 'a11y');
      await scan(page, 'app empty');
      await uploadReady(page, ['Employment_Agreement.pdf', 'Vendor_Contract_Draft.pdf']);
      await scan(page, 'library');

      const q = async (text: string) => {
        await page.getByLabel('Ask a question about your documents').fill(text);
        await page.keyboard.press('Enter');
      };
      await q('What is the notice period?');
      await expect(page.getByRole('article', { name: 'Grounded answer' })).toBeVisible();
      await page.getByRole('button', { name: 'Show source 1' }).first().click();
      await scan(page, 'grounded answer and lit source');
      await q("What's the CEO's salary?");
      await expect(page.getByRole('article', { name: 'Not found in your documents' })).toBeVisible();
      await scan(page, 'refusal');

      await card(page, 'Vendor_Contract_Draft.pdf')
        .getByRole('button', { name: 'Vendor_Contract_Draft.pdf', exact: true })
        .click();
      await page.getByRole('tab', { name: 'Summary' }).click();
      await expect(page.getByText('AI-generated overview')).toBeVisible();
      await scan(page, 'summary tab');

      await card(page, 'Vendor_Contract_Draft.pdf')
        .getByRole('button', { name: /^Delete / })
        .click();
      await scan(page, 'delete dialog');
      await page.keyboard.press('Escape');
    });
  });
}

test.describe('axe, phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('tabs', async ({ page }) => {
    await signupFresh(page, 'a11y');
    await scan(page, 'mobile chat');
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await scan(page, 'mobile library');
    await page.getByRole('button', { name: 'Sources', exact: true }).click();
    await scan(page, 'mobile sources');
  });
});

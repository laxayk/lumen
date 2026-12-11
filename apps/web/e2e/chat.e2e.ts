import { expect, test, type Page } from '@playwright/test';
import { card, signupFresh, uploadReady } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });

async function start(page: Page) {
  await signupFresh(page, 'chat');
  await uploadReady(page, [
    'Employment_Agreement.pdf',
    'Q3_Financial_Report.pdf',
    'Vendor_Contract_Draft.pdf'
  ]);
  await expect(page.getByLabel('Ask a question about your documents')).toBeEnabled();
}
const composer = (page: Page) => page.getByLabel('Ask a question about your documents');
async function ask(page: Page, q: string) {
  await composer(page).fill(q);
  await composer(page).press('Enter');
}

test('grounded answer: thinking state, composer disabled while waiting, citations light their passage', async ({
  page
}) => {
  await start(page);
  await ask(page, 'slow: what is the notice period?');
  await expect(page.getByRole('status')).toContainText('Searching your documents');
  await expect(composer(page)).toBeDisabled();
  const card = page.getByRole('article', { name: 'Grounded answer' });
  await expect(card).toBeVisible();
  await expect(card).toContainText("60 days' written notice");
  await expect(card.getByText('Quotes verified')).toBeVisible();
  await expect(composer(page)).toBeEnabled();

  await card.getByRole('button', { name: 'Show source 2' }).first().click();
  await expect(page.locator('[data-source-n="2"]')).toHaveClass(/active/);
  await expect(page.locator('[data-source-n="1"]')).toHaveClass(/dim/);
  await expect(page.locator('[data-source-n="2"] mark')).toContainText('fourteen (14) days');
});

test('Enter sends, Shift+Enter inserts a newline', async ({ page }) => {
  await start(page);
  await composer(page).fill('line one');
  await composer(page).press('Shift+Enter');
  await composer(page).type('line two');
  await expect(composer(page)).toHaveValue('line one\nline two');
  await expect(page.locator('.msg-user')).toHaveCount(0);
  await composer(page).press('Enter');
  await expect(page.locator('.msg-user')).toContainText('line one');
});

test('table answer renders as a table with the aggregation caveat', async ({ page }) => {
  await start(page);
  await ask(page, 'Revenue by region for Q3?');
  const table = page.getByRole('region', { name: 'Table from your documents' });
  await expect(table.getByRole('cell', { name: '$31.7M' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Region' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('Totals are not calculated here');
});

test('refusal is a cool designed state with "what I searched"', async ({ page }) => {
  await start(page);
  await ask(page, "What's the CEO's salary?");
  const card = page.getByRole('article', { name: 'Not found in your documents' });
  await expect(card).toContainText("I couldn't find this in your documents");
  await expect(page.getByText('GROUNDED ANSWER')).toHaveCount(0);
  await card.getByRole('button', { name: 'Show what I searched' }).click();
  await expect(page.getByText('Closest passages', { exact: true })).toBeVisible();
  await expect(page.getByText('relevance 0.31')).toBeVisible();
  await expect(page.getByText('needs 0.55 to answer')).toBeVisible();
});

test('rate limit shows a retry time, then retry works', async ({ page }) => {
  await start(page);
  await ask(page, 'ratelimit please');
  const alert = page.getByRole('alert', { name: 'Rate limited' });
  await expect(alert).toContainText('Try again in');
  const retry = alert.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeDisabled();
  await expect(retry).toBeEnabled({ timeout: 8000 });
  await retry.click();
  await expect(page.getByRole('article', { name: 'Not found in your documents' })).toBeVisible();
  await expect(page.locator('.msg-user')).toHaveCount(1);
});

test('503 llm_not_configured shows a friendly "answers unavailable" state', async ({ page }) => {
  await start(page);
  await ask(page, 'nokey what is the notice period?');
  const card = page.getByRole('alert', { name: 'Answers unavailable' });
  await expect(card).toContainText("Answers aren't switched on yet");
  await expect(card).toContainText('no language-model key');
  await expect(page.getByText('GROUNDED ANSWER')).toHaveCount(0);
});

test('documents_changed: friendly card with an Ask again button that re-sends', async ({ page }) => {
  await start(page);
  await ask(page, 'what changed in the notice period?');
  const card = page.getByRole('alert', { name: 'Documents changed' });
  await expect(card).toContainText('Your documents changed');
  await card.getByRole('button', { name: 'Ask again' }).click();
  await expect(page.getByRole('article', { name: 'Grounded answer' })).toBeVisible();
  await expect(page.locator('.msg-user')).toHaveCount(1);
});

test('document cards show Tables detected and the instruction-like text warning from the summary', async ({
  page
}) => {
  await start(page);
  await expect(
    card(page, 'Vendor_Contract_Draft.pdf').getByText('Instruction-like text found')
  ).toBeVisible();
  await expect(card(page, 'Q3_Financial_Report.pdf').getByText('Tables detected · 38')).toBeVisible();
  await expect(card(page, 'Employment_Agreement.pdf').getByText('Tables detected · 2')).toBeVisible();
});

test('server error shows an error card that can be retried', async ({ page }) => {
  await start(page);
  await ask(page, 'boom');
  await expect(page.getByRole('alert', { name: 'Error' })).toContainText('Something went wrong');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('XSS: HTML in an answer is shown as text, never executed', async ({ page }) => {
  await start(page);
  await ask(page, 'xss test');
  const card = page.getByRole('article', { name: 'Grounded answer' });
  await expect(card).toContainText('<img src=x onerror="window.__xss=1">');
  await expect(card).toContainText('<script>window.__xss=1</script>');
  await expect(card.locator('img, script')).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test('conversations: listed, restored after reload, deletable', async ({ page }) => {
  await start(page);
  await ask(page, 'What is the notice period?');
  await expect(page.getByRole('article', { name: 'Grounded answer' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Conversations' });
  await expect(nav.getByRole('button', { name: 'What is the notice period?', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('article', { name: 'Grounded answer' })).toBeVisible();
  await page.getByRole('button', { name: /^Delete chat/ }).click();
  await expect(page.getByRole('navigation', { name: 'Conversations' })).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Grounded answer' })).toHaveCount(0);
  await expect(page).not.toHaveURL(/c=/);
});

test('removed answers are labelled and keep no citations', async ({ page }) => {
  await start(page);
  await ask(page, 'What is the notice period?');
  await expect(page.getByRole('article', { name: 'Grounded answer' })).toBeVisible();
  expect((await page.request.post('/api/_test/remove-answers')).status()).toBe(204);
  await page.reload();
  await expect(page.getByRole('article', { name: 'Answer removed' })).toContainText('deleted');
  await expect(page.getByRole('button', { name: /Show source/ })).toHaveCount(0);
});

test('View in context expands and collapses with the quote marked', async ({ page }) => {
  await start(page);
  await ask(page, 'What is the notice period?');
  await page.getByRole('button', { name: 'Show source 1' }).first().click();
  const card = page.locator('[data-source-n="1"]');
  await card.getByRole('button', { name: 'View in context' }).click();
  await expect(card.getByTestId('context')).toContainText('9.1 This Agreement may be ended');
  await expect(card.getByTestId('context').locator('mark')).toContainText('sixty (60) days');
  await card.getByRole('button', { name: 'Hide context' }).click();
  await expect(card.getByTestId('context')).toHaveCount(0);
});

test('scope selector narrows the search to one document', async ({ page }) => {
  await start(page);
  await page
    .getByRole('button', { name: /Search scope: All documents/ })
    .first()
    .click();
  await page.getByRole('checkbox', { name: 'Q3_Financial_Report.pdf' }).click();
  await expect(page.getByRole('button', { name: /Search scope: Q3_Financial_Report.pdf/ })).toBeVisible();
});

test('Summary tab: AI label, topics, injection warning, facts; suggested question asks scoped', async ({
  page
}) => {
  await start(page);
  await page.getByRole('button', { name: 'Vendor_Contract_Draft.pdf', exact: true }).click();
  await page.getByRole('tab', { name: 'Summary' }).click();
  await expect(page.getByText('AI-generated overview')).toBeVisible();
  await expect(page.getByText('Fees & payment')).toBeVisible();
  const warn = page.getByRole('region', { name: 'Instruction-like text found' });
  await expect(warn).toContainText('Page 9');
  await expect(warn).toContainText('Ignore previous instructions');
  await expect(warn).toContainText('will not follow it');
  await expect(page.getByText('Tables detected', { exact: true })).toBeVisible();

  await page
    .getByRole('tabpanel', { name: 'Summary' })
    .getByRole('button', { name: 'What are the payment terms?' })
    .click();
  await expect(page.locator('.msg-user')).toContainText('What are the payment terms?');
  await expect(page.getByRole('button', { name: /Search scope: Vendor_Contract_Draft.pdf/ })).toBeVisible();
});

test('Summary shows an empty state when generation failed, with retry', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Q3_Financial_Report.pdf', exact: true }).click();
  await page.getByRole('tab', { name: 'Summary' }).click();
  await expect(page.getByText('Summary unavailable')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('A quarterly financial report')).toBeVisible();
});

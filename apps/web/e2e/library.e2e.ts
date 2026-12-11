import { expect, test, type Page } from '@playwright/test';
import { card, signupFresh, uploadFiles, uploadReady } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });

test('upload: card appears processing with live progress, then becomes ready', async ({ page }) => {
  await signupFresh(page, 'lib');
  await expect(page.getByText('Light up your documents')).toBeVisible();
  await uploadFiles(page, [{ name: 'slow_Contract.pdf' }]);
  const c = card(page, 'slow_Contract.pdf');
  await expect(c).toBeVisible();
  await expect(c.getByRole('progressbar')).toBeVisible();
  await expect(c).toContainText(/Reading page \d+ of 12|Embedding page|Waiting to start|Uploading/);
  await expect(c.getByText('Ready')).toBeVisible({ timeout: 15000 });
  await expect(c).toContainText('12 pages');
  await expect(c.getByRole('progressbar')).toHaveCount(0);
});

test('drag and drop anywhere on the page shows the veil and uploads', async ({ page }) => {
  await signupFresh(page, 'lib');
  await page.waitForTimeout(800); // let the app hydrate and attach its window drag listeners
  const fire = (type: string, name?: string) =>
    page.evaluate(
      ([t, n]) => {
        const dt = new DataTransfer();
        if (n) dt.items.add(new File(['dropped body'], n, { type: 'application/pdf' }));
        else dt.items.add(new File(['x'], 'probe.pdf'));
        window.dispatchEvent(
          new DragEvent(t as string, { dataTransfer: dt, bubbles: true, cancelable: true })
        );
      },
      [type, name ?? ''] as const
    );
  await fire('dragenter');
  await expect(page.getByText('Drop to add to your library')).toBeVisible();
  await fire('dragleave');
  await expect(page.getByText('Drop to add to your library')).toHaveCount(0);
  await fire('dragenter');
  await fire('drop', 'Dropped.pdf');
  await expect(page.getByText('Drop to add to your library')).toHaveCount(0);
  await expect(card(page, 'Dropped.pdf').getByText('Ready')).toBeVisible({ timeout: 15000 });
});

test('a scanned PDF fails with the specific reason and can be removed', async ({ page }) => {
  await signupFresh(page, 'lib');
  await uploadFiles(page, [{ name: 'scan_receipt.pdf' }]);
  const c = card(page, 'scan_receipt.pdf');
  await expect(c).toContainText("No text layer found. Scanned PDFs aren't supported yet.", {
    timeout: 15000
  });
  await expect(c.getByText('Ready')).toHaveCount(0);
  await c.getByRole('button', { name: 'Remove scan_receipt.pdf' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Delete scan_receipt.pdf?');
  await dialog.getByRole('button', { name: 'Delete everything' }).click();
  await expect(card(page, 'scan_receipt.pdf')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('Deleted “scan_receipt.pdf”');
});

test('replace from the card: v1 to v2 dialog, single current version afterwards', async ({ page }) => {
  await signupFresh(page, 'lib');
  await uploadReady(page, ['Agreement.pdf']);
  await card(page, 'Agreement.pdf').hover();
  await card(page, 'Agreement.pdf')
    .getByRole('button', { name: /^Replace Agreement.pdf/ })
    .click();
  await page.getByTestId('replace-input').setInputFiles({
    name: 'Agreement_final.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('a new version')
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Current · v1');
  await expect(dialog).toContainText('New · v2');
  await expect(dialog).toContainText('Agreement_final.pdf');
  await expect(dialog.getByRole('button', { name: 'Keep both separately' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Replace with v2' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page, 'Agreement.pdf')).toContainText('Updating to v2');
  await expect(card(page, 'Agreement.pdf').getByText('v2', { exact: true })).toBeVisible({ timeout: 15000 });
  await expect(page.locator('[data-doc-name="Agreement.pdf"]')).toHaveCount(1);
  await expect(card(page, 'Agreement.pdf')).not.toContainText('Updating');
});

test('same name with different content offers Replace or Keep both; same content is a duplicate', async ({
  page
}) => {
  await signupFresh(page, 'lib');
  await uploadReady(page, ['Policy.pdf']);

  await uploadFiles(page, [{ name: 'Policy.pdf', body: 'exactly the same as before' }]); // different from the first body
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('You already have a document with this name.');
  await dialog.getByRole('button', { name: 'Keep both separately' }).click();
  await expect(card(page, 'Policy (2).pdf').getByText('Ready')).toBeVisible({ timeout: 15000 });

  await uploadFiles(page, [{ name: 'Other.pdf', body: 'exactly the same as before' }]);
  await expect(page.getByRole('status')).toContainText('already in your library');
});

test('delete dialog lists what is removed, Escape cancels, confirm removes and toasts', async ({ page }) => {
  await signupFresh(page, 'lib');
  await uploadReady(page, ['Vendor_Contract_Draft.pdf']);
  const del = card(page, 'Vendor_Contract_Draft.pdf').getByRole('button', {
    name: /^Delete Vendor_Contract_Draft.pdf/
  });
  await del.focus();
  await del.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Delete Vendor_Contract_Draft.pdf?');
  for (const t of [
    'The original file',
    'All indexed text and search data',
    'Its summary and suggested questions',
    'Source quotes in your chats'
  ]) {
    await expect(dialog).toContainText(t);
  }
  // focus is trapped inside the dialog
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card(page, 'Vendor_Contract_Draft.pdf')).toBeVisible();

  await del.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete everything' }).click();
  await expect(card(page, 'Vendor_Contract_Draft.pdf')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(
    'Deleted “Vendor_Contract_Draft.pdf” and everything taken from it.'
  );
});

test('friendly errors: unsupported type, too large, throttled, quota, busy', async ({
  page
}: {
  page: Page;
}) => {
  await signupFresh(page, 'lib');
  await uploadFiles(page, [{ name: 'virus.exe' }]);
  await expect(page.locator('.toast')).toContainText("isn't a supported type");
  await page.getByTestId('file-input').setInputFiles({
    name: 'huge.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.alloc(10 * 1024 * 1024 + 1024, 97)
  });
  await expect(page.locator('.toast')).toContainText('10 MB');
  await uploadFiles(page, [{ name: 'throttle.pdf' }]);
  await expect(page.locator('.toast')).toContainText('too fast. Try again in 12 seconds');
  await expect(card(page, 'throttle.pdf')).toHaveCount(0);
  await uploadFiles(page, [{ name: 'quota.pdf' }]);
  await expect(page.locator('.toast')).toContainText('You have used your 200 MB of storage');
  await uploadFiles(page, [{ name: 'busy.pdf' }]);
  await expect(page.locator('.toast')).toContainText(
    'Lumen is busy processing other uploads. Try again in 20 seconds'
  );
});

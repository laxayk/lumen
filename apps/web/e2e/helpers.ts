import { expect, type Page } from '@playwright/test';

export async function signupFresh(page: Page, prefix = 'user') {
  await page.goto('/signup');
  await page
    .getByLabel('Email')
    .fill(`${prefix}${Date.now()}${Math.floor(Math.random() * 10000)}@example.com`);
  await page.getByLabel('Password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app/);
}

export const card = (page: Page, name: string) => page.locator(`[data-doc-name="${name}"]`);

export async function uploadFiles(page: Page, files: { name: string; body?: string }[]) {
  await page.getByTestId('file-input').setInputFiles(
    files.map((f) => ({
      name: f.name,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(f.body ?? `content of ${f.name}`)
    }))
  );
}

export async function uploadReady(page: Page, names: string[]) {
  await uploadFiles(
    page,
    names.map((name) => ({ name }))
  );
  for (const name of names) await expect(card(page, name).getByText('Ready')).toBeVisible({ timeout: 15000 });
}

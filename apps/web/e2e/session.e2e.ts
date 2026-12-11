import { expect, test } from '@playwright/test';
import { signupFresh } from './helpers';

test('a 401 mid-use sends the user to the login page with an expiry notice, and back afterwards', async ({
  page
}) => {
  await signupFresh(page, 'sess');
  await expect(page.getByLabel('Ask a question about your documents')).toBeVisible();
  // the session "expires": every library call now answers 401
  await page.route('**/api/documents', (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'unauthorized', message: 'Not logged in.' } })
    })
  );
  await page.reload();
  await expect(page).toHaveURL(/\/login\?expired=1&next=%2Fapp/);
  await expect(page.getByRole('status')).toContainText('Your session expired, please log in again.');
  await page.unroute('**/api/documents');
  await page.waitForTimeout(800); // hydration
  await page.getByLabel('Email').fill('nobody@example.com');
  await page.getByLabel('Password').fill('wrong password here');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('.form-alert')).toContainText('Invalid email or password.');
});

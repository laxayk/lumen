import { expect, test } from '@playwright/test';

const unique = () => `user${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`;
const PASSWORD = 'correct horse battery';

test('signup shows the privacy disclosure, lands in /app, logs out and is redirected', async ({ page }) => {
  await page.goto('/signup');
  await expect(page.getByRole('note')).toContainText('language-model provider');
  await expect(page.getByRole('note')).toContainText('never log document content');

  await page.getByLabel('Email').fill(unique());
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { name: 'New chat' })).toBeVisible();

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login/);
});

test('logged-out visit to /app redirects to login; logged-in visit to /login redirects to /app', async ({
  page
}) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?next=|\/login$/);

  await page.goto('/signup');
  await page.getByLabel('Email').fill(unique());
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.goto('/login');
  await expect(page).toHaveURL(/\/app$/);
});

test('weak password shows an inline rule and keeps the email', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Email').fill('keep.me@example.com');
  await page.getByLabel('Password').fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('form').getByRole('alert')).toContainText('at least 10');
  await expect(page.getByLabel('Email')).toHaveValue('keep.me@example.com');
  await expect(page).toHaveURL(/\/signup/);
});

test('wrong password shows the generic error', async ({ page }) => {
  const email = unique();
  await page.goto('/signup');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('wrong password here');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.locator('form').getByRole('alert')).toHaveText('Invalid email or password.');
  await expect(page.getByLabel('Email')).toHaveValue(email);
});

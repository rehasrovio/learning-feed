import { expect, test, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, finishOnboarding } from './journeys.js';

/**
 * The Sources screen on the LF-10 fixtures: see the sources, weight and mute one, add one
 * by URL, and get a reason next to the field when the address is not usable.
 */

const BLOG = 'Example Engineering Blog';

async function openSources(page: Page) {
  await page.goto('/');
  await finishOnboarding(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Sources' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sources' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: BLOG })).toBeVisible();
}

test('weight, mute and add a source', async ({ page }) => {
  await openSources(page);
  await expectNoAccessibilityViolations(page);

  const weight = page.getByRole('combobox', { name: `Weight for ${BLOG}` });
  await weight.selectOption('5');
  await expect(weight).toHaveValue('5');
  await expect(weight).toBeEnabled();

  const mute = page.getByRole('switch', { name: `Mute ${BLOG}` });
  await mute.click();
  await expect(mute).toBeChecked();

  const field = page.getByRole('textbox', { name: 'Add a source' });
  await field.fill('example');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Enter a full web address, starting with https://',
  );
  await expectNoAccessibilityViolations(page);

  await field.fill('https://blog.example.net/');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Added blog.example.net.' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('blog.example.net');
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });

  test('the Sources screen keeps contrast', async ({ page }) => {
    await openSources(page);

    await expectNoAccessibilityViolations(page);
  });
});

import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, finishOnboarding } from './journeys.js';

test('the privacy policy and terms open without signing in, and pass the accessibility scan', async ({
  page,
}) => {
  for (const [path, heading] of [
    ['/privacy.html', 'Privacy policy'],
    ['/terms.html', 'Terms'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    await expectNoAccessibilityViolations(page);
  }
});

test('Explore -> Account -> delete -> the account is gone and the device starts over', async ({
  page,
}) => {
  await page.goto('/');
  await finishOnboarding(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Explore' })
    .click();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Delete my account for good' }).click();

  await expect(page.getByRole('heading', { name: 'Your account is deleted' })).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.reload();
  await expect(
    page.getByRole('heading', { level: 1, name: 'What do you want to understand better?' }),
  ).toBeVisible();
});

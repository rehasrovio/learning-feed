import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, finishOnboarding } from './journeys.js';

/**
 * The editor's journey on the fixtures (LF-42): add a concept, review the draft the
 * fixture pipeline writes for it, edit it, approve it, and see it published. The fixture
 * caller is an editor; the server enforces the role in production.
 */
test('add a concept, edit its draft, approve it and see it published', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'Studio' })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Studio' })).toBeVisible();
  await expect(page.getByText('Nothing in "Awaiting review"')).toBeVisible();
  await expectNoAccessibilityViolations(page);

  await page.getByRole('textbox', { name: 'Concept' }).fill('Seasons');
  await page.getByRole('textbox', { name: 'Reference pages' }).fill('https://example.org/seasons');
  await page.getByRole('button', { name: 'Add to backlog' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added Seasons.' })).toBeVisible();

  await page
    .getByRole('list', { name: 'Awaiting review' })
    .getByRole('button', { name: /^Seasons/ })
    .click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Checks: ready for review' }),
  ).toBeVisible();
  await expect(page.locator('mark').first()).toBeVisible();
  await expectNoAccessibilityViolations(page);

  await page.getByRole('textbox', { name: 'Title' }).fill('Why Earth has seasons');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Why Earth has seasons' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Approve' }).click();
  const publish = page.getByRole('button', { name: 'Publish version 1' });
  await expect(publish).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Published as version 1/)).toBeVisible();

  await page.getByRole('button', { name: 'Back to the queue' }).click();
  await page.getByRole('combobox', { name: 'Show' }).selectOption('published');
  await expect(
    page
      .getByRole('list', { name: 'Published' })
      .getByRole('button', { name: /^Why Earth has seasons/ }),
  ).toBeVisible();
});

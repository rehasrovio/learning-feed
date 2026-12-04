import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** Steps shared by the journeys. */

/** First run on the fixtures: three topics, the starter sources, a batch of 20. */
export async function finishOnboarding(page: Page) {
  await expect(
    page.getByRole('heading', { level: 1, name: 'What do you want to get good at?' }),
  ).toBeVisible();
  for (const topic of ['Systems design', 'AI research', 'Databases']) {
    await page.getByRole('button', { name: topic }).click();
  }
  await page.getByRole('button', { name: 'Continue to sources' }).click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await page.getByRole('radio', { name: '20 cards' }).check();
  await page.getByRole('button', { name: 'Start reading' }).click();
}

/** Runs axe with the WCAG 2.2 AA rules and expects no violations. */
export async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

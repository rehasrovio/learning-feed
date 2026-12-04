import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The critical journey on the LF-10 fixtures: first run, open on Today, swipe through
 * the batch, reach Done. The fixture batch has five cards and starts on card 3, because
 * cards 1 and 2 were already decided on another device.
 */

const FIXTURE_CARDS_LEFT = 3;

/** Swipe distance in CSS pixels; well past the 48 px swipe threshold. */
const SWIPE_PX = 160;

async function finishOnboarding(page: Page) {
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

/** Drags across the card with the pointer, the way a finger swipes. */
async function swipe(page: Page, card: Locator, direction: 'up' | 'right' | 'left') {
  const box = await card.boundingBox();
  if (box === null) {
    throw new Error('The card is not on screen');
  }
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const [endX, endY] =
    direction === 'up'
      ? [startX, startY - SWIPE_PX]
      : [startX + (direction === 'right' ? SWIPE_PX : -SWIPE_PX), startY];
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 5 });
  await page.mouse.up();
}

async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test('first run, then open -> swipe through -> Done', async ({ page }) => {
  await page.goto('/');
  await expectNoAccessibilityViolations(page);
  await finishOnboarding(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  const progress = page.getByRole('progressbar', { name: "Today's batch" });
  await expect(progress).toHaveAttribute('aria-valuetext', '3 of 5');
  await expectNoAccessibilityViolations(page);

  const card = page.getByRole('article');
  await swipe(page, card, 'right');
  await expect(page.getByText('Saved to Library.')).toBeVisible();
  await expect(progress).toHaveAttribute('aria-valuetext', '4 of 5');
  await swipe(page, card, 'left');
  await expect(progress).toHaveAttribute('aria-valuetext', '5 of 5');
  await expect(page.getByRole('button', { name: 'Finish' })).toBeVisible();
  await swipe(page, card, 'up');

  await expect(
    page.getByRole('heading', { level: 1, name: "You're done for today." }),
  ).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText(/load more/i)).toHaveCount(0);
  const done = page.getByRole('region', { name: "You're done for today." });
  await expect(done.getByRole('button')).toHaveText(['Review a saved item', 'Close']);
  await expectNoAccessibilityViolations(page);
});

test('opens on Today every time, keeping its place', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Library' }).click();

  await page.reload();

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: "Today's batch" })).toHaveAttribute(
    'aria-valuetext',
    '4 of 5',
  );
});

test('reads the batch with the keyboard alone', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await expect(page.getByRole('article')).toBeVisible();

  for (let card = 0; card < FIXTURE_CARDS_LEFT; card += 1) {
    await page.keyboard.press('x');
  }

  await expect(
    page.getByRole('heading', { level: 1, name: "You're done for today." }),
  ).toBeFocused();
});

test('today is readable offline once loaded', async ({ page, context }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await expect(page.getByRole('article')).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  await context.setOffline(true);
  await page.reload();

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await expect(page.getByRole('article')).toBeVisible();
});

test('is installable: the manifest names the app and its icons', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).not.toBeNull();

  const manifest: unknown = await (await request.get(href ?? '')).json();

  expect(manifest).toMatchObject({
    name: 'Learning Feed',
    start_url: '/',
    display: 'standalone',
    icons: expect.arrayContaining([
      expect.objectContaining({ sizes: '192x192' }),
      expect.objectContaining({ sizes: '512x512' }),
    ]),
  });
});

test.describe('dark mode', () => {
  test.use({ colorScheme: 'dark' });

  test('follows the system and keeps contrast', async ({ page }) => {
    await page.goto('/');
    await finishOnboarding(page);
    await expect(page.getByRole('article')).toBeVisible();

    await expectNoAccessibilityViolations(page);
  });
});

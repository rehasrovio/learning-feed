import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoAccessibilityViolations, finishOnboarding } from './journeys.js';

/**
 * The critical journey on the LF-10 fixtures: first run, open on Today, swipe through
 * the batch, read the library card in the reader (LF-46), reach Done. The fixture batch
 * has six cards and starts on card 3, because cards 1 and 2 were already decided on
 * another device; card 6 is from the library.
 */

const FIXTURE_CARDS_LEFT = 4;

/** Swipe distance in CSS pixels; well past the 48 px swipe threshold. */
const SWIPE_PX = 160;

/** Drags across the card with the pointer, the way a finger swipes. */
async function swipe(page: Page, card: Locator, direction: 'up' | 'right') {
  const box = await card.boundingBox();
  if (box === null) {
    throw new Error('The card is not on screen');
  }
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  const [endX, endY] =
    direction === 'up' ? [startX, startY - SWIPE_PX] : [startX + SWIPE_PX, startY];
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 5 });
  await page.mouse.up();
}

test('first run, then open -> swipe through -> read a card -> Done', async ({ page }) => {
  await page.goto('/');
  await expectNoAccessibilityViolations(page);
  await finishOnboarding(page);

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  const progress = page.getByRole('progressbar', { name: "Today's batch" });
  await expect(progress).toHaveAttribute('aria-valuetext', '3 of 6');
  await expectNoAccessibilityViolations(page);

  const card = page.getByRole('article');
  // A sideways swipe neither saves nor moves on (LF-67).
  await swipe(page, card, 'right');
  await expect(progress).toHaveAttribute('aria-valuetext', '3 of 6');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved to Library')).toBeVisible();
  await expect(progress).toHaveAttribute('aria-valuetext', '4 of 6');
  await swipe(page, card, 'up');
  await expect(progress).toHaveAttribute('aria-valuetext', '5 of 6');
  await swipe(page, card, 'up');
  await expect(progress).toHaveAttribute('aria-valuetext', '6 of 6');

  await page.getByRole('button', { name: 'Read this' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Remember this' })).toBeVisible();
  await page
    .getByRole('group', { name: 'When is the Earth closest to the Sun?' })
    .getByRole('button', { name: 'In July' })
    .click();
  await expect(page.getByText('Not quite. The answer is: In early January')).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(progress).toHaveAttribute('aria-valuetext', '6 of 6');
  await expect(page.getByRole('button', { name: 'Finish' })).toBeVisible();
  await swipe(page, card, 'up');

  await expect(
    page.getByRole('heading', { level: 1, name: "You're done for today." }),
  ).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  await expect(page.getByText(/load more/i)).toHaveCount(0);
  const done = page.getByRole('region', { name: "You're done for today." });
  await expect(done.getByRole('region', { name: 'Saved today' }).getByRole('listitem')).toHaveCount(
    2,
  );
  // The fixture Library's unread item was saved on 3 December 2026, over three days ago.
  await expect(done.getByRole('button')).toHaveText([
    'Open',
    "Back to today's cards",
    'Review a saved item',
    'Close',
  ]);
  await expectNoAccessibilityViolations(page);
});

test('Done -> worth revisiting -> read it -> back to Done', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await expect(page.getByRole('article')).toBeVisible();
  for (let card = 0; card < FIXTURE_CARDS_LEFT; card += 1) {
    await page.keyboard.press('x');
  }

  const revisit = page.getByRole('region', { name: 'Worth revisiting' });
  await revisit.getByRole('button', { name: /^Open / }).click();
  await expect(page.getByRole('button', { name: 'Remove from Library' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(
    page.getByRole('heading', { level: 1, name: "You're done for today." }),
  ).toBeVisible();
  await expect(revisit).toHaveCount(0);
});

test('opens on Today every time, keeping its place', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Library' }).click();

  await page.reload();

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: "Today's batch" })).toHaveAttribute(
    'aria-valuetext',
    '4 of 6',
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

test('reads a lesson section by section, from a card link, and comes back', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await expect(page.getByRole('article')).toBeVisible();
  for (let card = 1; card < FIXTURE_CARDS_LEFT; card += 1) {
    await page.keyboard.press('j');
  }
  await page.keyboard.press('Enter');
  const goDeeper = page.getByRole('region', { name: 'Go deeper' });
  await goDeeper.getByRole('button').first().click();

  await expect(page.getByText(/^Section 1 of \d+$/)).toBeVisible();
  while (await page.getByRole('button', { name: 'Next' }).isVisible()) {
    await page.getByRole('button', { name: 'Next' }).click();
  }
  await expect(page.getByRole('heading', { name: 'Check your understanding' })).toBeVisible();
  await page.getByRole('button', { name: 'Show answer' }).first().click();
  await expectNoAccessibilityViolations(page);

  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('region', { name: 'Go deeper' })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
});

test('save on Today -> find it in the Library -> read it -> it moves to Done', async ({ page }) => {
  await page.goto('/');
  await finishOnboarding(page);
  await expect(page.getByRole('article')).toBeVisible();
  for (let card = 1; card < FIXTURE_CARDS_LEFT; card += 1) {
    await page.keyboard.press('j');
  }
  await page.keyboard.press('s');
  await page.getByRole('button', { name: 'Review a saved item' }).click();

  const saved = page.getByRole('list', { name: 'Library items' });
  const seasons = saved.getByRole('button', { name: /Seasons come from tilt, not distance/ });
  await expect(seasons).toBeVisible();
  await expectNoAccessibilityViolations(page);
  await seasons.click();
  await expect(page.getByRole('button', { name: 'Remove from Library' })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible();
  // Saved is a mark, not a place it leaves: a finished saved card is under Saved and Done.
  await expect(page.getByRole('radio', { name: 'Saved' })).toBeChecked();
  await expect(seasons).toBeVisible();
  await page.getByRole('radio', { name: 'Done' }).check();
  await expect(seasons).toBeVisible();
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

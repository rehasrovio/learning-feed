import {
  contentDetailSchema,
  todayResponseSchema,
  type InteractionInput,
  type TodayCard,
  type TodayResponse,
} from '@learning-feed/shared';
import { contentDetailFixtures, todayResponseFixtures } from '@learning-feed/shared/fixtures';
import type { FeedSource } from './feed-source.js';
import { createFixtureLibrary, type FixtureLibrary } from './fixture-library.js';
import { createFixtureSettings } from './fixture-settings.js';
import { createFixtureSubjects } from './fixture-subjects.js';
import { RejectedRequestError } from './request-errors.js';

const FIXTURE_CONTENT = Object.values(contentDetailFixtures).flatMap(({ card, lesson }) => [
  card,
  lesson,
]);

/**
 * The `FeedSource` for tests, the Playwright journeys and any build without an API address
 * (`VITE_API_BASE_URL` unset): the shared LF-10 fixtures, parsed through the same schemas
 * the HTTP implementation uses. It answers the fixture day's batch whatever date is asked
 * for; subjects, settings and the Library live in memory and nothing leaves the device.
 */
export function createFixtureFeedSource(
  library: FixtureLibrary = createFixtureLibrary(),
): FeedSource {
  return {
    ...createFixtureSettings(),
    getLibrary: library.getLibrary,
    ...createFixtureSubjects(),
    getToday: (_date, signal) => {
      signal.throwIfAborted();
      const today = todayResponseSchema.parse(todayResponseFixtures.ready);
      return Promise.resolve(withSentActions(today, library.recorded()));
    },
    getContent: (id, signal) => {
      signal.throwIfAborted();
      const detail = FIXTURE_CONTENT.find((candidate) => candidate.id === id);
      if (detail === undefined) {
        return Promise.reject(
          new RejectedRequestError('That content is not in the library.', undefined, 'not_found'),
        );
      }
      return Promise.resolve(contentDetailSchema.parse(detail));
    },
  };
}

/**
 * The fixture day's batch as the server would answer it after the actions sent: the latest
 * save, skip or unsave on each card from anywhere, and whether it was opened or finished
 * (LF-71). Without it, asking Today again after a send would forget what was just done.
 */
function withSentActions(today: TodayResponse, sent: readonly InteractionInput[]): TodayResponse {
  if (today.status !== 'ready') return today;
  return { ...today, cards: today.cards.map((card) => afterActions(card, sent)) };
}

function afterActions(card: TodayCard, sent: readonly InteractionInput[]): TodayCard {
  let { decision, opened, done } = card;
  for (const action of sent) {
    if (action.itemId !== card.item.id) continue;
    if (action.type === 'save' || action.type === 'skip') decision = action.type;
    if (action.type === 'unsave') decision = null;
    if (action.type === 'open') opened = true;
    if (action.type === 'done') done = true;
  }
  return { ...card, decision, opened, done };
}

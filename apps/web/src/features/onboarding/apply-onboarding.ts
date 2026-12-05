import {
  listAllTopics,
  type FeedSource,
  type StarterSource,
  type SuggestedTopic,
} from '../../data/feed-source.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import type { UpdateSettingsRequest } from '@learning-feed/shared';

export interface PickedOnboarding {
  readonly topics: readonly SuggestedTopic[];
  readonly sources: readonly StarterSource[];
  /** Batch size and the device's time zone, saved so the server builds the right batch. */
  readonly settings: UpdateSettingsRequest;
}

/**
 * Stores the first-run picks on the server and returns the ids of the picked topics.
 * Suggested topics are created (`POST /v1/topics`), starter sources added
 * (`POST /v1/sources`) and the batch settings saved (`PATCH /v1/settings`), all at once
 * since there are at most a handful.
 *
 * Safe to run again after a partial failure: a topic name the user already has (`conflict`)
 * is looked up instead of created, and a source already followed counts as added. Any
 * other failure is passed on, so the screen can say what went wrong and offer a retry.
 */
export async function applyOnboarding(
  source: Pick<FeedSource, 'createTopic' | 'listTopics' | 'addSource' | 'updateSettings'>,
  picked: PickedOnboarding,
  signal: AbortSignal,
): Promise<{ topicIds: string[] }> {
  const [topicIds] = await Promise.all([
    Promise.all(
      picked.topics.map(
        async (topic) => topic.id ?? (await createOrFindTopic(source, topic, signal)),
      ),
    ),
    Promise.all(picked.sources.map((starter) => addOrKeepSource(source, starter))),
    source.updateSettings(picked.settings),
  ]);
  return { topicIds };
}

async function createOrFindTopic(
  source: Pick<FeedSource, 'createTopic' | 'listTopics'>,
  topic: SuggestedTopic,
  signal: AbortSignal,
): Promise<string> {
  try {
    const created = await source.createTopic({ name: topic.name });
    return created.id;
  } catch (error) {
    if (!isConflict(error)) throw error;
    const wanted = topic.name.toLowerCase();
    const existing = (await listAllTopics(source, signal)).find(
      (candidate) => candidate.name.toLowerCase() === wanted,
    );
    if (existing === undefined) throw error;
    return existing.id;
  }
}

async function addOrKeepSource(
  source: Pick<FeedSource, 'addSource'>,
  starter: StarterSource,
): Promise<void> {
  try {
    await source.addSource({ url: starter.url, name: starter.name });
  } catch (error) {
    if (isConflict(error)) return;
    if (error instanceof RejectedRequestError) {
      // Say which starter failed, so the user can untick it and carry on.
      throw new RejectedRequestError(
        `Could not add ${starter.name}: ${error.message}`,
        error.fieldErrors,
        error.type,
      );
    }
    throw error;
  }
}

function isConflict(error: unknown): boolean {
  return error instanceof RejectedRequestError && error.type === 'conflict';
}

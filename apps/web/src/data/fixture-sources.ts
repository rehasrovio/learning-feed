import {
  createSourceRequestSchema,
  listSourcesResponseSchema,
  sourceViewSchema,
  updateSourceRequestSchema,
  type SourceType,
  type SourceView,
} from '@learning-feed/shared';
import { fixtureId, fixtureNow, sourcesApiFixtures } from '@learning-feed/shared/fixtures';
import type { z } from 'zod';
import type { FeedSource } from './feed-source.js';
import { RejectedRequestError } from './request-errors.js';

type SourcesPart = Pick<FeedSource, 'listSources' | 'addSource' | 'updateSource'>;

/** Numbered after the four fixture sources, so added ids never collide with them. */
const FIRST_ADDED_SOURCE_NUMBER = 100;

function fieldErrorsOf(error: z.ZodError): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length === 0 ? '_form' : issue.path.map(String).join('.');
    (grouped[key] ??= []).push(issue.message);
  }
  return grouped;
}

/**
 * Stands in for the server's feed detection, which this device cannot do: YouTube and
 * Hacker News links by host, everything else as a feed.
 */
function typeOf(url: URL): SourceType {
  if (url.hostname.endsWith('youtube.com') || url.hostname === 'youtu.be') return 'youtube';
  if (url.hostname === 'news.ycombinator.com') return 'hn';
  return 'rss';
}

/**
 * The Sources part of the fixture `FeedSource`: the LF-10 example sources, kept in memory
 * so weight, mute and add work on screen until the app talks to `/v1/sources`. Nothing
 * leaves the device and changes last until reload. Follows the API's rules: newest first,
 * paged by an opaque cursor, the same validation and a refusal for a URL already followed.
 */
export function createFixtureSources(): SourcesPart {
  let sources: SourceView[] = [...sourcesApiFixtures.listResponse.items].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  let added = 0;

  return {
    listSources: ({ cursor, limit }, signal) => {
      signal.throwIfAborted();
      const start = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(start) || start < 0) {
        return Promise.reject(new RejectedRequestError('This cursor was not issued by the API.'));
      }
      const end = start + limit;
      return Promise.resolve(
        listSourcesResponseSchema.parse({
          items: sources.slice(start, end),
          nextCursor: end < sources.length ? String(end) : null,
        }),
      );
    },

    addSource: (input) => {
      const parsed = createSourceRequestSchema.safeParse(input);
      if (!parsed.success) {
        return Promise.reject(
          new RejectedRequestError('The request body is not valid.', fieldErrorsOf(parsed.error)),
        );
      }
      const request = parsed.data;
      if (sources.some((source) => source.url === request.url)) {
        const message = 'You already follow this source.';
        return Promise.reject(new RejectedRequestError(message, { url: [message] }, 'conflict'));
      }
      added += 1;
      const url = new URL(request.url);
      const source = sourceViewSchema.parse({
        id: fixtureId('source', FIRST_ADDED_SOURCE_NUMBER + added),
        type: typeOf(url),
        name: request.name ?? url.hostname,
        url: request.url,
        weight: request.weight,
        muted: false,
        topicIds: request.topicIds,
        createdAt: fixtureNow,
        updatedAt: fixtureNow,
        stats: {
          itemsLast30Days: 0,
          shownLast30Days: 0,
          savedLast30Days: 0,
          skippedLast30Days: 0,
          lastFetchedAt: null,
          lastFetchError: null,
        },
      });
      sources = [source, ...sources];
      return Promise.resolve(source);
    },

    updateSource: (id, changes) => {
      const parsed = updateSourceRequestSchema.safeParse(changes);
      if (!parsed.success) {
        return Promise.reject(
          new RejectedRequestError('The request body is not valid.', fieldErrorsOf(parsed.error)),
        );
      }
      const current = sources.find((source) => source.id === id);
      if (current === undefined) {
        return Promise.reject(new RejectedRequestError('No such source.', {}, 'not_found'));
      }
      const { name, weight, muted, topicIds } = parsed.data;
      const updated = sourceViewSchema.parse({
        ...current,
        ...(name === undefined ? {} : { name }),
        ...(weight === undefined ? {} : { weight }),
        ...(muted === undefined ? {} : { muted }),
        ...(topicIds === undefined ? {} : { topicIds }),
        updatedAt: fixtureNow,
      });
      sources = sources.map((source) => (source.id === id ? updated : source));
      return Promise.resolve(updated);
    },
  };
}

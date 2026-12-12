import {
  createSourceResponseSchema,
  createTopicResponseSchema,
  followedSubjectsSchema,
  listSourcesResponseSchema,
  listTopicsResponseSchema,
  recordInteractionsResponseSchema,
  todayResponseSchema,
  updateSourceResponseSchema,
  userSettingsSchema,
} from '@learning-feed/shared';
import type { InteractionSender } from '../../features/actions/outbox.js';
import { listAllTopics, onboardingOptionsSchema, type FeedSource } from '../feed-source.js';
import { offeredTopics, STARTER_SOURCES } from '../onboarding-catalogue.js';
import type { ApiClient } from './api-client.js';

/**
 * Paths of the data routes. `/v1/today` and `/v1/interactions` are LF-10's contracts
 * (`batches/today-api.ts`, `interactions/interactions-api.ts`), served by LF-5.
 */
export const API_PATHS = {
  today: '/v1/today',
  topics: '/v1/topics',
  sources: '/v1/sources',
  interactions: '/v1/interactions',
  settings: '/v1/settings',
  subjects: '/v1/subjects',
} as const;

/**
 * The `FeedSource` that talks to the API. Bodies are built from the shared request types
 * and every answer is validated with the shared response schema by the client.
 */
export function createHttpFeedSource(api: ApiClient): FeedSource {
  const listTopics: FeedSource['listTopics'] = ({ cursor, limit }, signal) =>
    api.request({
      method: 'GET',
      path: API_PATHS.topics,
      query: { cursor, limit },
      schema: listTopicsResponseSchema,
      signal,
    });

  return {
    getToday: (date, signal) =>
      api.request({
        method: 'GET',
        path: API_PATHS.today,
        query: { date },
        schema: todayResponseSchema,
        signal,
      }),

    getOnboardingOptions: async (signal) => {
      const existing = await listAllTopics({ listTopics }, signal);
      return onboardingOptionsSchema.parse({
        topics: offeredTopics(existing),
        starterSources: STARTER_SOURCES,
      });
    },

    listTopics,

    createTopic: (request) =>
      api.request({
        method: 'POST',
        path: API_PATHS.topics,
        body: request,
        schema: createTopicResponseSchema,
      }),

    listSources: ({ cursor, limit }, signal) =>
      api.request({
        method: 'GET',
        path: API_PATHS.sources,
        query: { cursor, limit },
        schema: listSourcesResponseSchema,
        signal,
      }),

    addSource: (request) =>
      api.request({
        method: 'POST',
        path: API_PATHS.sources,
        body: request,
        schema: createSourceResponseSchema,
      }),

    getSubjects: (signal) =>
      api.request({
        method: 'GET',
        path: API_PATHS.subjects,
        schema: followedSubjectsSchema,
        signal,
      }),
    updateSubjects: (followed) =>
      api.request({
        method: 'PUT',
        path: API_PATHS.subjects,
        body: followed,
        schema: followedSubjectsSchema,
      }),
    getSettings: (signal) =>
      api.request({ method: 'GET', path: API_PATHS.settings, schema: userSettingsSchema, signal }),
    updateSettings: (change) =>
      api.request({
        method: 'PATCH',
        path: API_PATHS.settings,
        body: change,
        schema: userSettingsSchema,
      }),
    updateSource: (id, changes) =>
      api.request({
        method: 'PATCH',
        path: `${API_PATHS.sources}/${encodeURIComponent(id)}`,
        body: changes,
        schema: updateSourceResponseSchema,
      }),
  };
}

/** Sends queued actions with `POST /v1/interactions`; each carries its client id. */
export function createHttpInteractionSender(api: ApiClient): InteractionSender {
  return {
    send: (request, signal) =>
      api.request({
        method: 'POST',
        path: API_PATHS.interactions,
        body: request,
        schema: recordInteractionsResponseSchema,
        signal,
      }),
  };
}

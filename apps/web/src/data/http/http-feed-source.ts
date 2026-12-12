import {
  contentDetailSchema,
  libraryResponseSchema,
  followedSubjectsSchema,
  recordInteractionsResponseSchema,
  todayResponseSchema,
  userSettingsSchema,
} from '@learning-feed/shared';
import type { InteractionSender } from '../../features/actions/outbox.js';
import type { FeedSource } from '../feed-source.js';
import type { ApiClient } from './api-client.js';

/**
 * Paths of the data routes. `/v1/today` and `/v1/interactions` are LF-10's contracts
 * (`batches/today-api.ts`, `interactions/interactions-api.ts`), served by LF-5.
 */
export const API_PATHS = {
  today: '/v1/today',
  interactions: '/v1/interactions',
  settings: '/v1/settings',
  content: '/v1/content',
  library: '/v1/library',
  subjects: '/v1/subjects',
} as const;

/**
 * The `FeedSource` that talks to the API. Bodies are built from the shared request types
 * and every answer is validated with the shared response schema by the client.
 */
export function createHttpFeedSource(api: ApiClient): FeedSource {
  return {
    getToday: (date, signal) =>
      api.request({
        method: 'GET',
        path: API_PATHS.today,
        query: { date },
        schema: todayResponseSchema,
        signal,
      }),

    getContent: (id, signal) =>
      api.request({
        method: 'GET',
        path: `${API_PATHS.content}/${encodeURIComponent(id)}`,
        schema: contentDetailSchema,
        signal,
      }),

    getLibrary: ({ state, order, cursor, limit }, signal) =>
      api.request({
        method: 'GET',
        path: API_PATHS.library,
        query: { state, order, cursor, limit },
        schema: libraryResponseSchema,
        signal,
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

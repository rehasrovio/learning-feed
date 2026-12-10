import {
  backlogItemSchema,
  currentUserResponseSchema,
  studioContentDetailSchema,
  studioQueueQuerySchema,
  studioQueueResponseSchema,
} from '@learning-feed/shared';
import type { StudioSource } from '../studio-source.js';
import type { ApiClient } from './api-client.js';

/** Paths of the Content Studio routes (apps/api README). */
export const STUDIO_PATHS = {
  me: '/v1/me',
  queue: '/v1/studio/queue',
  backlog: '/v1/studio/backlog',
  content: (itemId: string) => `/v1/studio/content/${encodeURIComponent(itemId)}`,
} as const;

/** The `StudioSource` that talks to the API. */
export function createHttpStudioSource(api: ApiClient): StudioSource {
  const action = (itemId: string, name: string, body?: unknown, etag?: string) =>
    api.request({
      method: 'POST',
      path: `${STUDIO_PATHS.content(itemId)}/${name}`,
      body: body ?? {},
      ...(etag === undefined ? {} : { headers: { 'If-Match': etag } }),
      schema: studioContentDetailSchema,
    });

  return {
    getRole: async (signal) =>
      (
        await api.request({
          method: 'GET',
          path: STUDIO_PATHS.me,
          schema: currentUserResponseSchema,
          signal,
        })
      ).role,
    queue: (input, signal) => {
      // Parsed here so the query string carries the defaults the API would apply anyway.
      const { queue, subject, cursor, limit } = studioQueueQuerySchema.parse(input);
      return api.request({
        method: 'GET',
        path: STUDIO_PATHS.queue,
        query: { queue, subject, cursor, limit },
        schema: studioQueueResponseSchema,
        signal,
      });
    },
    detail: (itemId, signal) =>
      api.request({
        method: 'GET',
        path: STUDIO_PATHS.content(itemId),
        schema: studioContentDetailSchema,
        signal,
      }),
    addToBacklog: (request) =>
      api.request({
        method: 'POST',
        path: STUDIO_PATHS.backlog,
        body: request,
        schema: backlogItemSchema,
      }),
    updateDraft: (itemId, etag, request) =>
      api.request({
        method: 'PATCH',
        path: `${STUDIO_PATHS.content(itemId)}/draft`,
        body: request,
        headers: { 'If-Match': etag },
        schema: studioContentDetailSchema,
      }),
    approve: (itemId, etag) => action(itemId, 'approve', undefined, etag),
    reject: (itemId, reason) => action(itemId, 'reject', { reason }),
    regenerate: (itemId, note) => action(itemId, 'regenerate', { note }),
    archive: (itemId) => action(itemId, 'archive'),
  };
}

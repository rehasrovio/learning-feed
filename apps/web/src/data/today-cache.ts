import {
  localDateSchema,
  todayResponseSchema,
  type LocalDate,
  type TodayResponse,
} from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../platform/storage.js';
import type { FeedSource } from './feed-source.js';

/**
 * Today's batch kept on the device, so the first card shows before any network answer
 * and the batch stays readable offline. Only one day is kept: yesterday's batch is never
 * shown as today's.
 */
export const TODAY_CACHE_KEY = 'lf.today-cache.v1';

const cachedTodaySchema = z.object({
  date: localDateSchema,
  response: todayResponseSchema,
});

export interface TodayCache {
  read(date: LocalDate): TodayResponse | null;
  write(date: LocalDate, response: TodayResponse): void;
}

export function createTodayCache(store: KeyValueStore): TodayCache {
  return {
    read: (date) => {
      const cached = readJson(store, TODAY_CACHE_KEY, cachedTodaySchema);
      return cached !== null && cached.date === date ? cached.response : null;
    },
    write: (date, response) => {
      writeJson(store, TODAY_CACHE_KEY, { date, response });
    },
  };
}

/**
 * Wraps a source so each successful answer for today is cached, and a failed request
 * (offline, server down) falls back to the cached batch for the same day. With nothing
 * cached the original error propagates, so the screen can show its error state.
 */
export function withTodayCache(source: FeedSource, cache: TodayCache): FeedSource {
  return {
    getOnboardingOptions: (signal) => source.getOnboardingOptions(signal),
    listSources: (query, signal) => source.listSources(query, signal),
    addSource: (request) => source.addSource(request),
    updateSource: (id, changes) => source.updateSource(id, changes),
    getToday: async (date, signal) => {
      try {
        const response = await source.getToday(date, signal);
        cache.write(date, response);
        return response;
      } catch (error) {
        const cached = cache.read(date);
        if (cached === null) {
          throw error;
        }
        console.warn("Showing today's batch from this device; the source did not answer.", error);
        return cached;
      }
    },
  };
}

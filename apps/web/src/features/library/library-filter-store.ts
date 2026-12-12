import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';
import type { LibraryFilter } from './pending-actions.js';

/** The Library's filter, kept on the device so it survives a reload (LF-20). */
export const LIBRARY_FILTER_KEY = 'lf.library-filter.v1';

const filterSchema = z.enum(['unread', 'read', 'done', 'all']);

export function loadLibraryFilter(store: KeyValueStore): LibraryFilter {
  return readJson(store, LIBRARY_FILTER_KEY, filterSchema) ?? 'unread';
}

export function saveLibraryFilter(store: KeyValueStore, filter: LibraryFilter): void {
  writeJson(store, LIBRARY_FILTER_KEY, filter);
}

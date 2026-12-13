import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/** The Library's filter, kept on the device so it survives a reload (LF-20, LF-58, LF-68). */
export const LIBRARY_FILTER_KEY = 'lf.library-filter.v1';

const tabSchema = z.enum(['unread', 'saved', 'done']);

/**
 * The filters the screen offers. A filter kept from before (LF-58's 'all', LF-68's 'read')
 * falls back to Unread.
 */
export type LibraryTab = z.infer<typeof tabSchema>;

export function loadLibraryFilter(store: KeyValueStore): LibraryTab {
  return readJson(store, LIBRARY_FILTER_KEY, tabSchema) ?? 'unread';
}

export function saveLibraryFilter(store: KeyValueStore, filter: LibraryTab): void {
  writeJson(store, LIBRARY_FILTER_KEY, filter);
}

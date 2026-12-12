import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/** The Library's filter, kept on the device so it survives a reload (LF-20, LF-58). */
export const LIBRARY_FILTER_KEY = 'lf.library-filter.v1';

const tabSchema = z.enum(['unread', 'read', 'saved', 'done']);

/** The filters the screen offers. A filter kept from before LF-58 ('all') falls back. */
export type LibraryTab = z.infer<typeof tabSchema>;

export function loadLibraryFilter(store: KeyValueStore): LibraryTab {
  return readJson(store, LIBRARY_FILTER_KEY, tabSchema) ?? 'unread';
}

export function saveLibraryFilter(store: KeyValueStore, filter: LibraryTab): void {
  writeJson(store, LIBRARY_FILTER_KEY, filter);
}

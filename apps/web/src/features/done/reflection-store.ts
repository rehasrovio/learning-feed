import { idSchema } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/**
 * The optional one-line reflection on the Done screen, kept on the device for the batch it
 * was written for. Sending it to the server needs an endpoint that does not exist yet.
 */
export const REFLECTION_KEY = 'lf.reflection.v1';

/** One line: about two sentences. */
export const REFLECTION_MAX_CHARS = 280;

const reflectionSchema = z.object({
  batchId: idSchema,
  text: z.string().max(REFLECTION_MAX_CHARS),
});

export function loadReflection(store: KeyValueStore, batchId: string): string {
  const stored = readJson(store, REFLECTION_KEY, reflectionSchema);
  return stored?.batchId === batchId ? stored.text : '';
}

export function saveReflection(store: KeyValueStore, batchId: string, text: string): void {
  writeJson(store, REFLECTION_KEY, { batchId, text: text.slice(0, REFLECTION_MAX_CHARS) });
}

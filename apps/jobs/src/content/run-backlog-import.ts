import { addBacklogItem, type Database } from '@learning-feed/db';
import { createBacklogItemRequestSchema } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { readFile, stat } from 'node:fs/promises';
import { z } from 'zod';
import type { Logger } from '../observability/logger.js';

/**
 * The content-backlog-import job (LF-52): adds many backlog items at once from a JSON
 * file, each exactly as the Studio's "Add a concept" form would (`addBacklogItem`). Each
 * item is validated with the Studio's own schema. A concept that already has an item of
 * that type is skipped, so rerunning the same file is safe. An invalid item is reported
 * with its position and reason and the others are still added.
 *
 * File: `{ "format": "learning-feed/backlog@1", "items": [ { subject, subtopic?, concept,
 * type, difficulty, referenceUrls } ] }`.
 */

export const BACKLOG_FILE_FORMAT = 'learning-feed/backlog@1';
/** Most items one file may hold: several subjects' worth, and a bounded run. */
export const BACKLOG_FILE_MAX_ITEMS = 500;
/** Largest file read; 500 items with five URLs each fit well inside. */
export const BACKLOG_FILE_MAX_BYTES = 1024 * 1024;

const backlogFileSchema = z.object({
  format: z.literal(BACKLOG_FILE_FORMAT),
  // Items are validated one by one below, so one bad item does not reject the file.
  items: z.array(z.unknown()).min(1).max(BACKLOG_FILE_MAX_ITEMS),
});

/** The file itself cannot be used: nothing was added. */
export class BacklogFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BacklogFileError';
  }
}

export interface BacklogImportDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  readonly file: string;
}

export interface BacklogImportSummary {
  readonly added: number;
  /** Concepts that already had an item of that type. */
  readonly duplicates: number;
  readonly invalid: number;
}

async function readBacklogFile(file: string): Promise<unknown[]> {
  let text: string;
  try {
    if ((await stat(file)).size > BACKLOG_FILE_MAX_BYTES) {
      throw new BacklogFileError(`Larger than ${String(BACKLOG_FILE_MAX_BYTES)} bytes`);
    }
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error instanceof BacklogFileError) throw error;
    throw new BacklogFileError(`Cannot read ${file}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw new BacklogFileError('Not JSON');
  }
  const parsed = backlogFileSchema.safeParse(json);
  if (!parsed.success) throw new BacklogFileError(z.prettifyError(parsed.error));
  return parsed.data.items;
}

/** Throws `BacklogFileError` when the file is unreadable or not a backlog file. */
export async function runBacklogImport({
  db,
  logger,
  file,
}: BacklogImportDependencies): Promise<BacklogImportSummary> {
  const items = await readBacklogFile(file);
  const counts = { added: 0, duplicates: 0, invalid: 0 };
  // One at a time: two items about the same concept must meet in order.
  for (const [index, raw] of items.entries()) {
    const request = createBacklogItemRequestSchema.safeParse(raw);
    if (!request.success) {
      counts.invalid += 1;
      logger.log('error', 'content.backlog_item_invalid', {
        item: index + 1,
        reason: z.prettifyError(request.error),
      });
      continue;
    }
    const result = await addBacklogItem(db, request.data);
    if (result.ok) {
      counts.added += 1;
      logger.log('info', 'content.backlog_item_added', {
        contentItemId: result.item.itemId,
        type: result.item.type,
      });
    } else {
      counts.duplicates += 1;
      logger.log('info', 'content.backlog_item_duplicate', {
        item: index + 1,
        concept: request.data.concept,
        type: request.data.type,
      });
    }
  }
  logger.log('info', 'content.backlog_import_finished', { ...counts, items: items.length });
  return counts;
}

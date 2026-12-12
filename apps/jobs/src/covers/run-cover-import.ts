import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Logger } from '../observability/logger.js';
import {
  COVER_FILE_MAX_BYTES,
  COVER_FILE_SUFFIX,
  coverFileSchema,
  type CoverFile,
} from './cover-files.js';

/**
 * The cover-import job (LF-62): reads the cover files in the export folder and stores each
 * as its item's cover, replacing any earlier one. A cover is art, not content, so it goes
 * live without review; `coverSchema` is what keeps it within the design.
 *
 * - A file that is not a valid cover file (not JSON, too large, a shape or motion outside
 *   the schema) is reported with the reason and fails the run; nothing of it is stored.
 * - A cover for an item that does not exist is reported and skipped.
 *
 * Rerunning is safe: storing the same cover again changes nothing a reader sees.
 */

export interface CoverImportDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  readonly directory: string;
  readonly now?: () => Date;
}

export interface CoverImportSummary {
  readonly stored: number;
  /** Covers for items that do not exist. */
  readonly unknownItem: number;
  /** Files that are not a valid cover file. */
  readonly invalid: number;
}

type ReadResult =
  { readonly ok: true; readonly file: CoverFile } | { readonly ok: false; readonly reason: string };

async function readCoverFile(filePath: string): Promise<ReadResult> {
  const { size } = await stat(filePath);
  if (size > COVER_FILE_MAX_BYTES) {
    return { ok: false, reason: `Larger than ${String(COVER_FILE_MAX_BYTES)} bytes` };
  }
  let json: unknown;
  try {
    json = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch {
    return { ok: false, reason: 'Not JSON' };
  }
  const parsed = coverFileSchema.safeParse(json);
  return parsed.success
    ? { ok: true, file: parsed.data }
    : { ok: false, reason: z.prettifyError(parsed.error) };
}

export async function runCoverImport({
  db,
  logger,
  directory,
  now = () => new Date(),
}: CoverImportDependencies): Promise<CoverImportSummary> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(COVER_FILE_SUFFIX));
  const counts = { stored: 0, unknownItem: 0, invalid: 0 };

  for (const name of names.sort()) {
    const result = await readCoverFile(path.join(directory, name));
    if (!result.ok) {
      counts.invalid += 1;
      logger.log('error', 'cover.file_invalid', { file: name, reason: result.reason });
      continue;
    }
    const { itemId, writer, cover } = result.file;
    const item = await db
      .selectFrom('content_items')
      .select('id')
      .where('id', '=', itemId)
      .executeTakeFirst();
    if (item === undefined) {
      counts.unknownItem += 1;
      logger.log('warn', 'cover.item_unknown', { file: name, contentItemId: itemId });
      continue;
    }
    const values = { cover: JSON.stringify(cover), writer, updated_at: now() };
    await db
      .insertInto('content_covers')
      .values({ content_item_id: itemId, ...values })
      .onConflict((conflict) => conflict.column('content_item_id').doUpdateSet(values))
      .execute();
    counts.stored += 1;
    logger.log('info', 'cover.stored', { contentItemId: itemId, writer, motif: cover.motif });
  }

  logger.log('info', 'cover.import_finished', { ...counts, files: names.length });
  return counts;
}

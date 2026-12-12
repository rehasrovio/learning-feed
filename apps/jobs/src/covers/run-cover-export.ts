import type { Database } from '@learning-feed/db';
import { contentDocumentSchema } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../observability/logger.js';
import {
  COVER_INSTRUCTIONS,
  COVER_REQUEST_FORMAT,
  coverFileName,
  coverJsonSchema,
  coverRequestFileName,
  type CoverRequestFile,
} from './cover-files.js';

/**
 * The cover-export job (LF-62): writes a request file for each published item that has no
 * cover yet, oldest published first, with what the artist needs: the concept, the title,
 * the learning objective, the design's rules and the cover schema. Reads only, so it can
 * be rerun at any time; a request still open is overwritten.
 */

export interface CoverExportDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The folder the request files go to; created when missing. */
  readonly directory: string;
  readonly limit: number;
}

export interface CoverExportSummary {
  readonly exported: number;
  readonly directory: string;
}

export async function runCoverExport({
  db,
  logger,
  directory,
  limit,
}: CoverExportDependencies): Promise<CoverExportSummary> {
  const rows = await db
    .selectFrom('content_items as ci')
    .innerJoin('content_versions as v', (join) =>
      join.onRef('v.content_item_id', '=', 'ci.id').onRef('v.version', '=', 'ci.published_version'),
    )
    .innerJoin('concepts as c', 'c.id', 'ci.concept_id')
    .leftJoin('content_covers as cover', 'cover.content_item_id', 'ci.id')
    .select(['ci.id', 'ci.type', 'c.subject', 'c.name as concept', 'v.document'])
    .where('ci.status', '=', 'published')
    .where('cover.content_item_id', 'is', null)
    .orderBy('v.published_at')
    .orderBy('ci.id')
    .limit(limit)
    .execute();

  await mkdir(directory, { recursive: true });
  for (const row of rows) {
    const document = contentDocumentSchema.parse(row.document);
    const file: CoverRequestFile = {
      format: COVER_REQUEST_FORMAT,
      itemId: row.id,
      type: row.type,
      subject: row.subject,
      concept: row.concept,
      title: document.title,
      learningObjective: document.body.learningObjective,
      coverFile: coverFileName(row.id),
      instructions: COVER_INSTRUCTIONS,
      coverSchema: coverJsonSchema(),
    };
    await writeFile(
      path.join(directory, coverRequestFileName(row.id)),
      `${JSON.stringify(file, null, 2)}\n`,
    );
  }
  const summary = { exported: rows.length, directory };
  logger.log('info', 'cover.export_finished', summary);
  return summary;
}

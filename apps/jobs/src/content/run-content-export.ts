import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../observability/logger.js';
import {
  answerFileName,
  REQUEST_FILE_FORMAT,
  requestFileName,
  type RequestFile,
} from './draft-files.js';
import { dueCandidates } from './draft-pipeline.js';
import { answerJsonSchema, buildDraftInput, systemInstruction } from './draft-prompt.js';

/**
 * The content-export job (LF-49): writes each backlog item due for a draft to a request
 * file, with the same instruction, input and answer schema Gemini gets, so a writer
 * outside the app (Claude Code, a person, another model) can draft it without database
 * access. Reads only; nothing is claimed or changed, so it can be rerun at any time. A
 * request for an item that is still due is overwritten with its current input.
 */

/** Items exported when no limit is given: a session's worth of drafting. */
export const EXPORT_LIMIT_DEFAULT = 20;
/** Most items one export writes. */
export const EXPORT_LIMIT_MAX = 100;

export interface ContentExportDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The folder the request files go to; created when missing. */
  readonly directory: string;
  readonly limit: number;
}

export interface ContentExportSummary {
  readonly exported: number;
  readonly directory: string;
}

export async function runContentExport({
  db,
  logger,
  directory,
  limit,
}: ContentExportDependencies): Promise<ContentExportSummary> {
  const candidates = await dueCandidates(db, { limit });
  await mkdir(directory, { recursive: true });
  for (const candidate of candidates) {
    const file: RequestFile = {
      format: REQUEST_FILE_FORMAT,
      itemId: candidate.itemId,
      inputSha256: candidate.inputSha256,
      type: candidate.type,
      concept: candidate.request.concept,
      answerFile: answerFileName(candidate.itemId),
      instructions: systemInstruction(candidate.request),
      input: buildDraftInput(candidate.request),
      answerSchema: answerJsonSchema(candidate.type),
    };
    await writeFile(
      path.join(directory, requestFileName(candidate.itemId)),
      `${JSON.stringify(file, null, 2)}\n`,
    );
    logger.log('info', 'content.request_exported', {
      contentItemId: candidate.itemId,
      type: candidate.type,
    });
  }
  const summary = { exported: candidates.length, directory };
  logger.log('info', 'content.export_finished', summary);
  return summary;
}

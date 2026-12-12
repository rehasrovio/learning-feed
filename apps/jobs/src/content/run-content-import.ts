import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { Logger } from '../observability/logger.js';
import {
  ANSWER_FILE_MAX_BYTES,
  ANSWER_FILE_SUFFIX,
  answerFileSchema,
  FILE_PROMPT_VERSION,
  type AnswerFile,
} from './draft-files.js';
import { acceptAnswer, dueCandidates, startRun, type PipelineContext } from './draft-pipeline.js';

/**
 * The content-import job (LF-49): reads the answer files a writer left in the export
 * folder and puts each through the same pipeline as a Gemini answer: a `generation_runs`
 * row, validation, the automated checks, and a draft awaiting review. Never publishes.
 *
 * - An answer whose item is no longer due (drafted since, archived) is passed over.
 * - An answer to an input that has changed since the export (a source recollected, a new
 *   regeneration request) is refused as stale: export again and redraft.
 * - An invalid or blocked draft is quarantined on its run with the reason, as for Gemini.
 * - A file that is not a readable answer file is reported and fails the run.
 *
 * Rerunning is safe: a succeeded run for the same input is never repeated.
 */

export interface ContentImportDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The export folder holding the answer files. */
  readonly directory: string;
  readonly now?: () => Date;
  readonly signal?: AbortSignal;
}

export interface ContentImportSummary {
  readonly drafted: number;
  readonly quarantined: number;
  /** Answers to an input that changed after the export. */
  readonly stale: number;
  /** Answers for items no longer waiting for a draft. */
  readonly notDue: number;
  /** Answers passed over: already imported for this input, or out of attempts. */
  readonly skipped: number;
  /** Files that are not a valid answer file. */
  readonly unreadable: number;
  readonly cancelled: boolean;
}

type ReadResult =
  | { readonly ok: true; readonly file: AnswerFile }
  | { readonly ok: false; readonly reason: string };

async function readAnswerFile(filePath: string): Promise<ReadResult> {
  const { size } = await stat(filePath);
  if (size > ANSWER_FILE_MAX_BYTES) {
    return { ok: false, reason: `Larger than ${String(ANSWER_FILE_MAX_BYTES)} bytes` };
  }
  let json: unknown;
  try {
    json = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
  } catch {
    return { ok: false, reason: 'Not JSON' };
  }
  const parsed = answerFileSchema.safeParse(json);
  return parsed.success
    ? { ok: true, file: parsed.data }
    : { ok: false, reason: z.prettifyError(parsed.error) };
}

/** The folder's answer files, in name order; unreadable ones are logged and counted. */
async function readAnswerFiles(
  directory: string,
  logger: Logger,
): Promise<{ readonly files: AnswerFile[]; readonly unreadable: number }> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(ANSWER_FILE_SUFFIX));
  const files: AnswerFile[] = [];
  for (const name of names.sort()) {
    const result = await readAnswerFile(path.join(directory, name));
    if (result.ok) files.push(result.file);
    else
      logger.log('error', 'content.answer_file_unreadable', { file: name, reason: result.reason });
  }
  return { files, unreadable: names.length - files.length };
}

export async function runContentImport(
  dependencies: ContentImportDependencies,
): Promise<ContentImportSummary> {
  const { db, logger, directory } = dependencies;
  const signal = dependencies.signal ?? new AbortController().signal;
  const context: PipelineContext = { db, logger, now: dependencies.now ?? (() => new Date()) };
  const { files, unreadable } = await readAnswerFiles(directory, logger);
  const counts = { drafted: 0, quarantined: 0, stale: 0, notDue: 0, skipped: 0, unreadable };

  const itemIds = [...new Set(files.map((file) => file.itemId))];
  const due = await dueCandidates(db, { limit: itemIds.length, itemIds });
  const candidateByItem = new Map(due.map((candidate) => [candidate.itemId, candidate]));

  for (const file of files) {
    if (signal.aborted) break;
    const fields = { contentItemId: file.itemId, writer: file.writer };
    const candidate = candidateByItem.get(file.itemId);
    if (candidate === undefined) {
      counts.notDue += 1;
      logger.log('info', 'content.answer_not_due', fields);
      continue;
    }
    if (candidate.inputSha256 !== file.inputSha256) {
      counts.stale += 1;
      logger.log('warn', 'content.answer_stale', fields);
      continue;
    }
    const producer = { model: file.writer, promptVersion: FILE_PROMPT_VERSION };
    const runId = await startRun(db, producer, candidate, context.now());
    if (runId === null) {
      counts.skipped += 1;
      continue;
    }
    // The answer file holds the draft as JSON; the pipeline takes it as a model's text.
    const answer = { text: JSON.stringify(file.answer), finish: 'completed' };
    counts[await acceptAnswer(context, candidate, runId, answer)] += 1;
  }

  const summary: ContentImportSummary = { ...counts, cancelled: signal.aborted };
  logger.log('info', 'content.import_finished', { ...summary, files: files.length + unreadable });
  return summary;
}

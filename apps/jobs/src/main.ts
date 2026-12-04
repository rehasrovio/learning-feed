import { createPostgresDatabase } from '@learning-feed/db';
import { runCli } from './cli.js';
import { createGeminiSummarizer } from './enrichment/gemini/gemini-summarizer.js';
import { createHttpClient } from './http/http-client.js';
import { createFetchers } from './ingestion/fetchers/fetchers.js';
import { stdoutLogger } from './observability/logger.js';

/**
 * Entry point: `node apps/jobs/dist/main.js migrate | migrate:down | ingest | enrich`.
 * On SIGTERM or SIGINT (a cancelled Actions run) no new work starts, work in flight is
 * cancelled and recorded, and the database pool is closed before the process exits.
 */
const shutdown = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    stdoutLogger.log('warn', 'jobs.shutdown_requested', { signal });
    shutdown.abort();
  });
}

process.exitCode = await runCli(process.argv.slice(2), {
  environment: process.env,
  logger: stdoutLogger,
  openDatabase: createPostgresDatabase,
  createFetchers: () => createFetchers(createHttpClient()),
  createSummarizer: (config) =>
    createGeminiSummarizer({ apiKey: config.geminiApiKey, model: config.geminiModel }),
  signal: shutdown.signal,
});

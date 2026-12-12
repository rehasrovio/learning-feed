import { PGlite } from '@electric-sql/pglite';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Database } from '@learning-feed/db';
import { Kysely, PGliteDialect } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runCli, type CliDependencies } from './cli.js';
import { SummarizerError } from './enrichment/summarizer.js';
import { answer, fakeSummarizer } from './enrichment/testing/fake-summarizer.js';
import { fakeDraftWriter } from './content/testing/fake-draft-writer.js';
import { createHttpClient } from './http/http-client.js';
import { createFetchers } from './ingestion/fetchers/fetchers.js';
import type { LogFields, LogLevel } from './observability/logger.js';
import { recordedFetch, resolveToPublicAddress } from './testing/recorded-fetch.js';

const DATABASE_URL = 'postgres://jobs@db.example.test/learning_feed';
const FEED_URL = 'https://engineering.example.com/feed.xml';
/** A made-up key, built at runtime so the secret scanner does not flag a literal. */
const GEMINI_API_KEY = ['test', 'key', 'x'.repeat(30)].join('-');

/**
 * Each command closes its database when done, as it must in production. The tests keep
 * one in-process Postgres across commands, so they hand over a view of it whose `close`
 * does nothing, and close the real one themselves.
 */
function keepOpen(pglite: PGlite) {
  return {
    get closed() {
      return pglite.closed;
    },
    get ready() {
      return pglite.ready;
    },
    get waitReady() {
      return pglite.waitReady;
    },
    query: pglite.query.bind(pglite),
    transaction: pglite.transaction.bind(pglite),
    close: () => Promise.resolve(),
  };
}

describe('jobs CLI', () => {
  let pglite: PGlite;
  let logs: { level: LogLevel; event: string; fields: LogFields }[];
  let openedUrls: string[];

  beforeEach(() => {
    pglite = new PGlite();
    logs = [];
    openedUrls = [];
  });

  afterEach(async () => {
    await pglite.close();
  });

  function dependencies(overrides: Partial<CliDependencies> = {}): CliDependencies {
    return {
      environment: { DATABASE_URL },
      logger: {
        log(level, event, fields = {}) {
          logs.push({ level, event, fields });
        },
      },
      openDatabase: (url) => {
        openedUrls.push(url);
        return new Kysely<Database>({ dialect: new PGliteDialect({ pglite: keepOpen(pglite) }) });
      },
      createFetchers: () =>
        createFetchers(
          createHttpClient({
            fetch: recordedFetch({ [FEED_URL]: { fixture: 'blog-rss2.xml' } }).fetch,
            sleep: () => Promise.resolve(),
            resolveHost: resolveToPublicAddress,
          }),
        ),
      createHttpClient: () =>
        createHttpClient({
          fetch: recordedFetch({}).fetch,
          sleep: () => Promise.resolve(),
          resolveHost: resolveToPublicAddress,
        }),
      createDraftWriter: () => fakeDraftWriter([]),
      createSummarizer: () => fakeSummarizer([answer('A short summary.', ['queues'])]),
      signal: new AbortController().signal,
      ...overrides,
    };
  }

  async function tableCount(): Promise<number> {
    const { rows } = await pglite.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_name NOT LIKE 'kysely_%'",
    );
    return rows[0]?.count ?? 0;
  }

  async function addFeedSource(url: string): Promise<void> {
    const userId = 'a0000000-0000-4000-8000-000000000001';
    await pglite.query(
      "INSERT INTO users (id, email) VALUES ($1, 'owner@example.com') ON CONFLICT DO NOTHING",
      [userId],
    );
    await pglite.query(
      "INSERT INTO sources (id, user_id, type, name, url) VALUES (gen_random_uuid(), $1, 'rss', $2, $2)",
      [userId, url],
    );
  }

  it('refuses an unknown command without touching the database', async () => {
    await expect(runCli(['seed'], dependencies())).resolves.toBe(2);
    expect(openedUrls).toEqual([]);
    expect(logs[0]).toMatchObject({ level: 'error', event: 'jobs.unknown_command' });
  });

  it('refuses to start without DATABASE_URL', async () => {
    await expect(runCli(['migrate'], dependencies({ environment: {} }))).resolves.toBe(2);
    expect(openedUrls).toEqual([]);
    expect(logs[0]).toMatchObject({ event: 'jobs.config_invalid' });
  });

  it('migrates up, does nothing on a rerun, and migrates back down', async () => {
    await expect(runCli(['migrate'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(25);
    expect(openedUrls).toEqual([DATABASE_URL]);

    await expect(runCli(['migrate'], dependencies())).resolves.toBe(0);
    expect(
      logs.filter((entry) => entry.event === 'migrations.finished').at(-1)?.fields,
    ).toMatchObject({
      count: 0,
    });

    // LF-45 drops user_subjects; the draft review state (LF-41) adds no table.
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(24);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(24);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(23);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(23);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(22);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(21);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(12);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(9);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(7);
    await expect(runCli(['migrate:down'], dependencies())).resolves.toBe(0);
    expect(await tableCount()).toBe(0);
  });

  it('reports the editorial pipeline, with no rates before any review', async () => {
    await runCli(['migrate'], dependencies());

    await expect(runCli(['content-report'], dependencies())).resolves.toBe(0);

    expect(logs).toContainEqual(
      expect.objectContaining({
        event: 'content.report',
        fields: expect.objectContaining({ reviewed: 0, approvalRate: null }) as unknown,
      }),
    );
  });

  describe('content-export and content-import', () => {
    let directory: string;

    beforeEach(async () => {
      directory = await mkdtemp(path.join(tmpdir(), 'lf-cli-content-'));
    });

    afterEach(async () => {
      await rm(directory, { recursive: true, force: true });
    });

    it('exports into the folder given with --dir and needs no Gemini key', async () => {
      await runCli(['migrate'], dependencies());

      await expect(
        runCli(['content-export', '--dir', directory, '--limit', '5'], dependencies()),
      ).resolves.toBe(0);

      expect(await readdir(directory)).toEqual([]);
      expect(logs).toContainEqual(
        expect.objectContaining({
          event: 'content.export_finished',
          fields: { exported: 0, directory },
        }),
      );
    });

    it('fails an import that met a file it could not read', async () => {
      await runCli(['migrate'], dependencies());
      await writeFile(path.join(directory, 'x.answer.json'), 'not json');

      await expect(runCli(['content-import', '--dir', directory], dependencies())).resolves.toBe(1);
    });

    it('imports a backlog file and fails on a file that is not one', async () => {
      await runCli(['migrate'], dependencies());
      const file = path.join(directory, 'backlog.json');
      await writeFile(
        file,
        JSON.stringify({
          format: 'learning-feed/backlog@1',
          items: [
            {
              subject: 'science',
              concept: 'Seasons',
              type: 'card',
              difficulty: 'beginner',
              referenceUrls: ['https://example.org/seasons'],
            },
          ],
        }),
      );

      await expect(
        runCli(['content-backlog-import', '--file', file], dependencies()),
      ).resolves.toBe(0);
      await writeFile(file, 'nope');
      await expect(
        runCli(['content-backlog-import', '--file', file], dependencies()),
      ).resolves.toBe(1);

      expect(logs).toContainEqual(
        expect.objectContaining({ event: 'content.backlog_file_invalid' }),
      );
    });

    it.each([
      [['content-backlog-import']],
      [['content-import', '--file', 'x.json']],
      [['content-export', '--limit', '0']],
      [['content-export', '--limit', 'ten']],
      [['content-import', '--limit', '5']],
      [['content-export', '--unknown']],
      [['migrate', '--dir', 'somewhere']],
    ])('refuses %j as a usage error without opening the database', async (args) => {
      await expect(runCli(args, dependencies())).resolves.toBe(2);

      expect(openedUrls).toEqual([]);
      expect(logs).toContainEqual(expect.objectContaining({ event: 'jobs.usage_invalid' }));
    });
  });

  it('ingests the active sources and succeeds', async () => {
    await runCli(['migrate'], dependencies());
    await addFeedSource(FEED_URL);

    await expect(runCli(['ingest'], dependencies())).resolves.toBe(0);

    const { rows } = await pglite.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM items',
    );
    expect(rows[0]?.count).toBe(2);
  });

  it('fails the run when every source failed, so the scheduled job shows red', async () => {
    await runCli(['migrate'], dependencies());
    await addFeedSource('https://gone.example.com/feed.xml');

    await expect(runCli(['ingest'], dependencies())).resolves.toBe(1);
  });

  it('logs and fails when the database is not migrated', async () => {
    await expect(runCli(['ingest'], dependencies())).resolves.toBe(1);
    expect(logs.at(-1)).toMatchObject({ level: 'error', event: 'jobs.failed' });
  });

  describe('build-batch', () => {
    async function batchCounts(): Promise<{ batches: number; cards: number }> {
      const { rows } = await pglite.query<{ batches: number; cards: number }>(
        'SELECT (SELECT count(*)::int FROM daily_batches) AS batches, (SELECT count(*)::int FROM batch_items) AS cards',
      );
      return rows[0] ?? { batches: 0, cards: 0 };
    }

    /** After 06:00 UTC, the build time of the default 07:00 UTC refresh. */
    const BUILD_AT = new Date('2026-12-04T06:10:00Z');

    async function addItem(n: number): Promise<void> {
      await pglite.query(
        `INSERT INTO items (id, user_id, source_id, dedupe_key, canonical_url, content_hash, kind,
           url, title, fetched_at, raw_payload_format, raw_payload_body)
         SELECT gen_random_uuid(), user_id, id, $1, $2, $3, 'article', $2, $1, $4, 'xml', '<item/>'
         FROM sources LIMIT 1`,
        [
          `Post ${String(n)}`,
          `https://blog.example.com/${String(n)}`,
          String(n).padStart(64, '0'),
          '2026-12-04T05:00:00Z',
        ],
      );
    }

    it('builds the due batch from unenriched items, and a rerun changes nothing', async () => {
      await runCli(['migrate'], dependencies());
      await addFeedSource(FEED_URL);
      await addItem(1);
      await addItem(2);
      const atBuildTime = dependencies({ now: () => BUILD_AT });

      await expect(runCli(['build-batch'], atBuildTime)).resolves.toBe(0);
      expect(await batchCounts()).toEqual({ batches: 1, cards: 2 });

      await expect(runCli(['build-batch'], atBuildTime)).resolves.toBe(0);
      expect(await batchCounts()).toEqual({ batches: 1, cards: 2 });
      expect(
        logs.filter((entry) => entry.event === 'batch.run_finished').at(-1)?.fields,
      ).toMatchObject({ built: 0, alreadyBuilt: 1, failed: 0 });
    });

    it('fails the run when a user cannot be built, so the scheduled job shows red', async () => {
      await runCli(['migrate'], dependencies());
      await addFeedSource(FEED_URL);
      await pglite.query("UPDATE users SET time_zone = 'Mars/Olympus_Mons'");

      await expect(runCli(['build-batch'], dependencies({ now: () => BUILD_AT }))).resolves.toBe(1);
      expect(logs.some((entry) => entry.event === 'batch.user_failed')).toBe(true);
    });
  });

  describe('enrich', () => {
    const enrichEnvironment = { DATABASE_URL, GEMINI_API_KEY, GEMINI_MODEL: 'gemini-3.8-flash' };

    async function countRows(table: 'items' | 'item_enrichments'): Promise<number> {
      const { rows } = await pglite.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM ${table}`,
      );
      return rows[0]?.count ?? 0;
    }

    it('refuses to start without GEMINI_API_KEY, naming it, without touching the database', async () => {
      await expect(
        runCli(['enrich'], dependencies({ environment: { DATABASE_URL } })),
      ).resolves.toBe(2);
      expect(openedUrls).toEqual([]);
      expect(logs[0]).toMatchObject({ event: 'jobs.config_invalid' });
      expect(String(logs[0]?.fields['issues'])).toContain('GEMINI_API_KEY');
    });

    it('enriches the ingested items with the configured model and succeeds', async () => {
      const models: string[] = [];
      await runCli(['migrate'], dependencies());
      await addFeedSource(FEED_URL);
      await runCli(['ingest'], dependencies());

      await expect(
        runCli(
          ['enrich'],
          dependencies({
            environment: enrichEnvironment,
            createSummarizer: (config) => {
              models.push(config.geminiModel);
              return fakeSummarizer([answer('A short summary.', ['queues'])], config.geminiModel);
            },
          }),
        ),
      ).resolves.toBe(0);

      expect(models).toEqual(['gemini-3.8-flash']);
      expect(await countRows('item_enrichments')).toBe(await countRows('items'));
      expect(await countRows('item_enrichments')).toBeGreaterThan(0);
    });

    it('succeeds on a used-up quota, using the fallback', async () => {
      await runCli(['migrate'], dependencies());
      await addFeedSource(FEED_URL);
      await runCli(['ingest'], dependencies());

      await expect(
        runCli(
          ['enrich'],
          dependencies({
            environment: enrichEnvironment,
            createSummarizer: () =>
              fakeSummarizer([new SummarizerError('quota_exhausted', 'HTTP 429')]),
          }),
        ),
      ).resolves.toBe(0);
      expect(await countRows('item_enrichments')).toBe(await countRows('items'));
    });

    it('fails the run when the model refuses the request, so the scheduled job shows red', async () => {
      await runCli(['migrate'], dependencies());
      await addFeedSource(FEED_URL);
      await runCli(['ingest'], dependencies());

      await expect(
        runCli(
          ['enrich'],
          dependencies({
            environment: enrichEnvironment,
            createSummarizer: () =>
              fakeSummarizer([new SummarizerError('misconfigured', 'HTTP 400: API key not valid')]),
          }),
        ),
      ).resolves.toBe(1);
      expect(logs.at(-1)).toMatchObject({ level: 'error', event: 'jobs.failed' });
      expect(JSON.stringify(logs)).not.toContain(GEMINI_API_KEY);
    });
  });
});

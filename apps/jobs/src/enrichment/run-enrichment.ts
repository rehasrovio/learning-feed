import type { Database } from '@learning-feed/db';
import { enrichmentSchema, type Enrichment, type Topic } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';
import type { EnrichmentCandidate } from '../candidates/candidate-records.js';
import { loadCandidatePool, preRank } from './candidates.js';
import {
  countEnrichedSince,
  listUserIds,
  quarantineAnswer,
  saveEnrichment,
} from './enrichment-store.js';
import { extractiveSummary, extractiveTags } from './extractive-summary.js';
import { readItemText, type ItemText } from './item-text.js';
import { parseModelAnswer } from './model-answer.js';
import { SummarizerError, type Summarizer, type SummarizerFailure } from './summarizer.js';

/**
 * Most items enriched per user in any 24 hours. A batch holds at most 30 cards, so 60
 * summaries leave room for the batch to choose, and stay well inside Gemini's free tier.
 */
export const DAILY_ENRICHMENT_LIMIT = 60;
/**
 * Most items enriched per user in one run. The job runs every three hours, so items
 * fetched later in the day still get a share of the daily limit.
 */
export const RUN_ENRICHMENT_LIMIT = 15;

const MS_PER_DAY = 86_400_000;

export interface EnrichmentDependencies {
  readonly db: Kysely<Database>;
  readonly summarizer: Summarizer;
  readonly logger: Logger;
  readonly now?: () => Date;
  /** Aborted on shutdown: the item in progress is dropped and nothing new starts. */
  readonly signal?: AbortSignal;
  readonly dailyLimit?: number;
  readonly runLimit?: number;
}

export interface EnrichmentSummary {
  /** Items that got a summary from the model. */
  readonly enrichedByModel: number;
  /** Items that got the extractive fallback (quota used up, or a quarantined answer). */
  readonly enrichedExtractively: number;
  /** Model answers that failed validation and were quarantined. */
  readonly quarantined: number;
  /** Candidate rows that did not pass the shared contracts (logged with the reason). */
  readonly unusableRows: number;
  /**
   * Why the model stopped being asked during this run, or `null` when it never did.
   * `quota_exhausted` switches to the fallback; `unavailable` leaves the remaining items
   * for the next run.
   */
  readonly modelStopped: Extract<SummarizerFailure, 'quota_exhausted' | 'unavailable'> | null;
  /** True when shutdown stopped the run early. */
  readonly cancelled: boolean;
}

interface RunState {
  enrichedByModel: number;
  enrichedExtractively: number;
  quarantined: number;
  unusableRows: number;
  modelStopped: EnrichmentSummary['modelStopped'];
  cancelled: boolean;
}

interface RunContext {
  readonly db: Kysely<Database>;
  readonly summarizer: Summarizer;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly signal: AbortSignal;
  readonly state: RunState;
}

/** What to do with one item: an enrichment to store, or leave it for a later run. */
type ItemOutcome = { readonly enrichment: Enrichment } | { readonly leave: true };

function extractiveEnrichment(
  candidate: EnrichmentCandidate,
  itemText: ItemText,
  createdAt: Date,
): Enrichment {
  return enrichmentSchema.parse({
    itemId: candidate.item.id,
    summary: extractiveSummary({ title: candidate.item.title, text: itemText.text }),
    tags: extractiveTags(itemText.categories),
    method: 'extractive',
    model: null,
    createdAt: createdAt.toISOString(),
  });
}

/** Asks the model, validates its answer, and falls back or defers as the failure says. */
async function enrichItem(
  candidate: EnrichmentCandidate,
  topics: readonly Topic[],
  context: RunContext,
): Promise<ItemOutcome> {
  const { item } = candidate;
  const itemText = readItemText(item.rawPayload);
  const fallback = (): ItemOutcome => ({
    enrichment: extractiveEnrichment(candidate, itemText, context.now()),
  });
  if (context.state.modelStopped === 'quota_exhausted') return fallback();
  if (context.state.modelStopped === 'unavailable') return { leave: true };

  const { summarizer } = context;
  let answer;
  try {
    answer = await summarizer.summarize(
      {
        title: item.title,
        kind: item.kind,
        text: itemText.text,
        preferredTags: topics.map((topic) => topic.name.trim().toLowerCase()),
      },
      context.signal,
    );
  } catch (error) {
    if (!(error instanceof SummarizerError)) throw error;
    switch (error.failure) {
      case 'cancelled':
        context.state.cancelled = true;
        return { leave: true };
      case 'misconfigured':
        throw error;
      case 'quota_exhausted':
      case 'unavailable':
        context.state.modelStopped = error.failure;
        context.logger.log('warn', `enrichment.model_${error.failure}`, {
          itemId: item.id,
          userId: item.userId,
          model: summarizer.model,
          message: error.message,
        });
        return error.failure === 'quota_exhausted' ? fallback() : { leave: true };
    }
  }

  const parsed = parseModelAnswer(answer.text, {
    itemId: item.id,
    model: summarizer.model,
    createdAt: context.now(),
  });
  if (parsed.ok) return { enrichment: parsed.enrichment };

  const detail =
    parsed.reason === 'empty_answer'
      ? `${parsed.detail} (finish: ${answer.finish})`
      : parsed.detail;
  await quarantineAnswer(context.db, {
    userId: item.userId,
    itemId: item.id,
    model: summarizer.model,
    reason: parsed.reason,
    detail,
    rawOutput: answer.text,
    at: context.now(),
  });
  context.state.quarantined += 1;
  context.logger.log('warn', 'enrichment.answer_quarantined', {
    itemId: item.id,
    userId: item.userId,
    model: summarizer.model,
    reason: parsed.reason,
    detail: detail.slice(0, 200),
  });
  return fallback();
}

/** Enriches the user's best candidates, within what the daily limit leaves. */
async function enrichUser(userId: string, context: RunContext, limits: Limits): Promise<void> {
  const now = context.now();
  const usedToday = await countEnrichedSince(
    context.db,
    userId,
    new Date(now.getTime() - MS_PER_DAY),
  );
  const allowance = Math.min(limits.run, limits.daily - usedToday);
  if (allowance <= 0) {
    context.logger.log('info', 'enrichment.daily_limit_reached', { userId, usedToday });
    return;
  }

  const pool = await loadCandidatePool(context.db, userId, now);
  for (const row of pool.unusable) {
    context.logger.log('warn', 'enrichment.candidate_unusable', {
      userId,
      itemId: row.itemId,
      reason: row.reason,
    });
  }
  context.state.unusableRows += pool.unusable.length;

  for (const candidate of preRank(pool, now, allowance)) {
    if (context.signal.aborted) context.state.cancelled = true;
    if (context.state.cancelled) return;
    const startedMs = Date.now();
    const outcome = await enrichItem(candidate, pool.topics, context);
    if ('leave' in outcome) continue;

    const stored = await saveEnrichment(context.db, userId, outcome.enrichment);
    if (!stored) continue; // Another run enriched it first; nothing to count.
    if (outcome.enrichment.method === 'ai') context.state.enrichedByModel += 1;
    else context.state.enrichedExtractively += 1;
    context.logger.log('info', 'enrichment.item_enriched', {
      itemId: candidate.item.id,
      userId,
      sourceId: candidate.source.id,
      method: outcome.enrichment.method,
      model: outcome.enrichment.model,
      tags: outcome.enrichment.tags.length,
      durationMs: Date.now() - startedMs,
    });
  }
}

interface Limits {
  readonly daily: number;
  readonly run: number;
}

/**
 * Gives each user's most promising new items a summary and topic tags, once (LF-4).
 * Rerunnable at any time: an item that has an enrichment is never picked again, and the
 * database keeps only the first if two runs overlap.
 *
 * - The model's answer is validated; one that fails is quarantined with its reason and
 *   the item gets the extractive fallback.
 * - When the free-tier quota runs out, the rest of the run uses the fallback and the run
 *   still succeeds.
 * - When the model is unavailable after retries, the rest is left for the next run.
 * - A refused request (bad key, unknown model) throws: falling back would hide it.
 */
export async function runEnrichment(
  dependencies: EnrichmentDependencies,
): Promise<EnrichmentSummary> {
  const context: RunContext = {
    db: dependencies.db,
    summarizer: dependencies.summarizer,
    logger: dependencies.logger,
    now: dependencies.now ?? (() => new Date()),
    signal: dependencies.signal ?? new AbortController().signal,
    state: {
      enrichedByModel: 0,
      enrichedExtractively: 0,
      quarantined: 0,
      unusableRows: 0,
      modelStopped: null,
      cancelled: false,
    },
  };
  const limits: Limits = {
    daily: dependencies.dailyLimit ?? DAILY_ENRICHMENT_LIMIT,
    run: dependencies.runLimit ?? RUN_ENRICHMENT_LIMIT,
  };

  let afterId: string | null = null;
  do {
    const page = await listUserIds(context.db, afterId);
    for (const userId of page.userIds) {
      if (context.signal.aborted) context.state.cancelled = true;
      if (context.state.cancelled) break;
      await enrichUser(userId, context, limits);
    }
    afterId = context.state.cancelled ? null : page.nextAfterId;
  } while (afterId !== null);

  const summary: EnrichmentSummary = { ...context.state };
  const degraded = summary.modelStopped !== null || summary.quarantined > 0;
  context.logger.log(degraded ? 'warn' : 'info', 'enrichment.run_finished', {
    ...summary,
    model: context.summarizer.model,
  });
  return summary;
}

import {
  addDays,
  localDateAt,
  type BatchSize,
  type LocalDate,
  type TodayCard,
  type TodayQuery,
  type TodayResponse,
} from '@learning-feed/shared';
import { InvalidInputError } from '../common/domain-errors.js';
import type { FirstBatchBuilder } from './first-batch.js';

/**
 * Application logic for the Today screen: the signed-in user's batch for one local day,
 * with each card's verdict so far, or why there is none. The batch itself is built by the
 * daily job (`apps/jobs`, `build-batch`); reading it never builds or changes anything.
 */

/**
 * How far the asked-for day may be from the user's own today, in days. Every place on
 * Earth is within a day of any other's date, so a device anywhere is within this, while a
 * client cannot page through old or future batches through `date`.
 */
export const TODAY_DATE_TOLERANCE_DAYS = 1;

/** A stored batch without its cards. */
export interface StoredBatchHeader {
  readonly id: string;
  readonly batchDate: LocalDate;
  readonly size: BatchSize;
  readonly generatedAt: Date;
}

/** A stored batch as the Today screen draws it, in card order. */
export interface StoredTodayBatch {
  readonly batch: StoredBatchHeader;
  readonly cards: readonly TodayCard[];
}

/** Data access the Today logic needs; `createTodayStore` implements it on Postgres. */
export interface TodayStore {
  /** The user's IANA time zone (`users.time_zone`). */
  findTimeZone(userId: string): Promise<string>;
  /**
   * The user's batch for that day with its cards in order, each with the latest save or
   * skip and whether it was opened (actions taken on that card in this batch) or ever
   * finished (LF-70);
   * `undefined` when there is none.
   */
  findBatch(userId: string, batchDate: LocalDate): Promise<StoredTodayBatch | undefined>;
  /** True when the user follows at least one subject (library only since LF-54). */
  followsSubjects(userId: string): Promise<boolean>;
}

export interface TodayServiceDependencies {
  readonly store: TodayStore;
  readonly now: () => Date;
  /** Builds a new user's first batch when Today finds none (LF-63); optional in tests. */
  readonly firstBatch?: FirstBatchBuilder;
}

/** `date` if it is within a day of the user's today; otherwise the request is refused. */
function boundedDate(requested: LocalDate | undefined, today: LocalDate): LocalDate {
  if (requested === undefined) return today;
  const earliest = addDays(today, -TODAY_DATE_TOLERANCE_DAYS);
  const latest = addDays(today, TODAY_DATE_TOLERANCE_DAYS);
  if (requested < earliest || requested > latest) {
    throw new InvalidInputError('The date is too far from today.', {
      date: [`Must be within a day of today (${earliest} to ${latest})`],
    });
  }
  return requested;
}

export function createTodayService({ store, now, firstBatch }: TodayServiceDependencies) {
  return {
    /**
     * Today's batch for the user. `query.date` is the device's local day; without it, the
     * day in the user's stored time zone. Only a day within one of the user's today is
     * accepted (`TODAY_DATE_TOLERANCE_DAYS`), so `GET /today` cannot read other days.
     *
     * A user who never had a batch gets theirs built here for their today (LF-63), so a
     * new user reads straight after onboarding instead of waiting for the hourly job.
     */
    async get(userId: string, query: TodayQuery): Promise<TodayResponse> {
      const timeZone = await store.findTimeZone(userId);
      const today = localDateAt(now(), timeZone);
      const batchDate = boundedDate(query.date, today);

      let stored = await store.findBatch(userId, batchDate);
      if (stored === undefined && batchDate === today && firstBatch !== undefined) {
        await firstBatch.buildIfFirst(userId, batchDate);
        stored = await store.findBatch(userId, batchDate);
      }
      if (stored === undefined) {
        const reason = (await store.followsSubjects(userId)) ? 'not_built_yet' : 'no_sources';
        return { status: 'not_ready', batchDate, reason };
      }
      return {
        status: 'ready',
        batch: {
          id: stored.batch.id,
          batchDate: stored.batch.batchDate,
          size: stored.batch.size,
          generatedAt: stored.batch.generatedAt.toISOString(),
        },
        cards: [...stored.cards],
      };
    },
  };
}

export type TodayService = ReturnType<typeof createTodayService>;

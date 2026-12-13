import type { CARD_DECISIONS } from '@learning-feed/shared';
import { idSchema, type InteractionInput, type TodayCard } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/**
 * Where the reader is in today's batch, kept on the device so a reload or an offline
 * restart continues on the same card. Pure functions over plain data; the Today screen
 * wires them to React state and storage.
 *
 * What the user decided (save, skip) is not kept here: it is the server's answer with the
 * actions still waiting in the outbox applied on top, as the Library does, so Today and
 * the Library always agree (LF-71). A copy kept here went stale once a save was taken back
 * elsewhere, such as Remove from Library.
 */

export type CardDecision = (typeof CARD_DECISIONS)[number];

export interface TodayProgress {
  batchId: string;
  /** Index of the card on screen; equal to the number of cards once the batch is finished. */
  cursor: number;
  /** Item ids of cards the reader has moved past or acted on. */
  seenItemIds: readonly string[];
  /** Item ids of cards finished in the reader on this device (LF-70); the server's `done` adds the rest. */
  doneItemIds: readonly string[];
}

export type ProgressCommand =
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'decide'; decision: CardDecision }
  | { type: 'finish' }
  /** Takes back a save (the toast's Undo): the card is on screen again. */
  | { type: 'undo_save'; itemId: string }
  /** Back to the first card after the end: the batch stays readable all day (LF-68). */
  | { type: 'restart' };

export const TODAY_PROGRESS_KEY = 'lf.today-progress.v1';

const storedProgressSchema = z.object({
  batchId: idSchema,
  cursor: z.number().int().min(0),
  // A `decisions` map stored before LF-71 is dropped on reading; the server's answer wins.
  seenItemIds: z.array(idSchema),
  // Progress stored before LF-70 has no done list; the server's `done` covers it.
  // (An `openedItemIds` list stored by LF-68 is dropped on reading.)
  doneItemIds: z.array(idSchema).default([]),
});

/**
 * Progress to start from: what this device stored for the same batch, or else the first
 * card the user has not decided on yet (decisions may come from another device).
 */
export function startProgress(
  batchId: string,
  cards: readonly TodayCard[],
  stored: TodayProgress | null,
): TodayProgress {
  if (stored !== null && stored.batchId === batchId) {
    return { ...stored, cursor: Math.min(stored.cursor, cards.length) };
  }
  const firstUndecided = cards.findIndex((card) => card.decision === null);
  return {
    batchId,
    cursor: firstUndecided === -1 ? cards.length : firstUndecided,
    seenItemIds: [],
    doneItemIds: [],
  };
}

export function applyCommand(
  progress: TodayProgress,
  cards: readonly TodayCard[],
  command: ProgressCommand,
): TodayProgress {
  switch (command.type) {
    case 'undo_save':
      return undoSave(progress, cards, command.itemId);
    case 'restart':
      return { ...progress, cursor: 0 };
  }
  const current = cards[progress.cursor];
  if (current === undefined) {
    // The batch is finished; there is nothing further to move to or decide on.
    return progress;
  }
  const seenItemIds = progress.seenItemIds.includes(current.item.id)
    ? progress.seenItemIds
    : [...progress.seenItemIds, current.item.id];
  switch (command.type) {
    case 'next':
      return { ...progress, seenItemIds, cursor: progress.cursor + 1 };
    case 'previous':
      return { ...progress, cursor: Math.max(0, progress.cursor - 1) };
    case 'decide':
      return { ...progress, seenItemIds, cursor: progress.cursor + 1 };
    case 'finish':
      return { ...progress, seenItemIds, cursor: cards.length };
  }
}

function undoSave(
  progress: TodayProgress,
  cards: readonly TodayCard[],
  itemId: string,
): TodayProgress {
  const index = cards.findIndex((card) => card.item.id === itemId);
  return index === -1 ? progress : { ...progress, cursor: index };
}

export function isFinished(progress: TodayProgress, cards: readonly TodayCard[]): boolean {
  return progress.cursor >= cards.length;
}

/**
 * Where a card stands, which is where it ends up in the Library (LF-70): finished (Done),
 * kept (Saved), or not done yet, opened, skipped or not (Unread after today). Done comes
 * first: a saved card that was finished shows Done.
 */
export type CardStanding = 'done' | 'saved' | 'not_done';

export function standingOf(
  progress: TodayProgress,
  card: TodayCard,
  pending: readonly InteractionInput[],
): CardStanding {
  if (card.done || progress.doneItemIds.includes(card.item.id)) return 'done';
  return decisionFor(card, pending) === 'save' ? 'saved' : 'not_done';
}

/**
 * Notes on the device that a card of `batchId` was finished in the reader, so Today shows
 * it as Done at once, offline too (LF-70). Does nothing when the device holds no progress
 * for that batch: the server's `done` shows it on the next load.
 */
export function recordDone(store: KeyValueStore, batchId: string, itemId: string): void {
  const progress = loadProgress(store);
  if (progress?.batchId !== batchId) return;
  if (progress.doneItemIds.includes(itemId)) return;
  saveProgress(store, { ...progress, doneItemIds: [...progress.doneItemIds, itemId] });
}

/**
 * The decision that counts for a card: the server's, with this device's actions not sent
 * yet applied in order. A save waits as `save`, a skip as `skip`, and an `unsave` (Undo,
 * Remove from Library) leaves no decision.
 */
export function decisionFor(
  card: TodayCard,
  pending: readonly InteractionInput[],
): CardDecision | null {
  let decision = card.decision;
  for (const action of pending) {
    if (action.itemId !== card.item.id) continue;
    if (action.type === 'save' || action.type === 'skip') decision = action.type;
    if (action.type === 'unsave') decision = null;
  }
  return decision;
}

export interface BatchSummary {
  /** Cards the reader saw or decided on, here or on another device. */
  read: number;
  saved: number;
  /** Titles of the cards saved, in card order (LF-21). */
  savedTitles: readonly string[];
}

export function summarise(
  progress: TodayProgress,
  cards: readonly TodayCard[],
  pending: readonly InteractionInput[],
): BatchSummary {
  const seen = new Set(progress.seenItemIds);
  const saved = cards.filter((card) => decisionFor(card, pending) === 'save');
  return {
    read: cards.filter((card) => seen.has(card.item.id) || decisionFor(card, pending) !== null)
      .length,
    saved: saved.length,
    savedTitles: saved.map((card) => card.item.title),
  };
}

export function loadProgress(store: KeyValueStore): TodayProgress | null {
  return readJson(store, TODAY_PROGRESS_KEY, storedProgressSchema);
}

export function saveProgress(store: KeyValueStore, progress: TodayProgress): void {
  writeJson(store, TODAY_PROGRESS_KEY, progress);
}

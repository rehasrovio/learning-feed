import { CARD_DECISIONS, idSchema, type TodayCard } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/**
 * Where the reader is in today's batch and what they decided, kept on the device so a
 * reload or an offline restart continues on the same card. Pure functions over plain
 * data; the Today screen wires them to React state and storage.
 */

export type CardDecision = (typeof CARD_DECISIONS)[number];

export interface TodayProgress {
  batchId: string;
  /** Index of the card on screen; equal to the number of cards once the batch is finished. */
  cursor: number;
  /** Decisions made on this device, by item id. They win over what the server sent. */
  decisions: Readonly<Record<string, CardDecision>>;
  /** Item ids of cards the reader has moved past or acted on. */
  seenItemIds: readonly string[];
  /** Item ids of cards opened on this device (LF-68); the server's `opened` adds the rest. */
  openedItemIds: readonly string[];
}

export type ProgressCommand =
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'decide'; decision: CardDecision }
  | { type: 'finish' }
  /** Takes back a save (the toast's Undo): the card is undecided and on screen again. */
  | { type: 'undo_save'; itemId: string }
  /** Marks a card as read: it was opened in the reader or its link followed (LF-68). */
  | { type: 'opened'; itemId: string }
  /** Back to the first card after the end: the batch stays readable all day (LF-68). */
  | { type: 'restart' };

export const TODAY_PROGRESS_KEY = 'lf.today-progress.v1';

const storedProgressSchema = z.object({
  batchId: idSchema,
  cursor: z.number().int().min(0),
  decisions: z.record(idSchema, z.enum(CARD_DECISIONS)),
  seenItemIds: z.array(idSchema),
  // Progress stored before LF-68 has no opened list; the server's `opened` covers it.
  openedItemIds: z.array(idSchema).default([]),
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
    decisions: {},
    seenItemIds: [],
    openedItemIds: [],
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
    case 'opened':
      return progress.openedItemIds.includes(command.itemId)
        ? progress
        : { ...progress, openedItemIds: [...progress.openedItemIds, command.itemId] };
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
      return {
        ...progress,
        seenItemIds,
        cursor: progress.cursor + 1,
        decisions: { ...progress.decisions, [current.item.id]: command.decision },
      };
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
  if (index === -1 || progress.decisions[itemId] !== 'save') {
    return progress;
  }
  const decisions = Object.fromEntries(
    Object.entries(progress.decisions).filter(([id]) => id !== itemId),
  );
  return { ...progress, cursor: index, decisions };
}

export function isFinished(progress: TodayProgress, cards: readonly TodayCard[]): boolean {
  return progress.cursor >= cards.length;
}

/** Whether a card has been read: opened here or, as the server says, anywhere (LF-68). */
export function isRead(progress: TodayProgress, card: TodayCard): boolean {
  return card.opened || progress.openedItemIds.includes(card.item.id);
}

/** The decision that counts for a card: this device's, else the server's. */
export function decisionFor(progress: TodayProgress, card: TodayCard): CardDecision | null {
  return progress.decisions[card.item.id] ?? card.decision;
}

export interface BatchSummary {
  /** Cards the reader saw or decided on, here or on another device. */
  read: number;
  saved: number;
  /** Titles of the cards saved, in card order (LF-21). */
  savedTitles: readonly string[];
}

export function summarise(progress: TodayProgress, cards: readonly TodayCard[]): BatchSummary {
  const seen = new Set(progress.seenItemIds);
  return {
    read: cards.filter((card) => seen.has(card.item.id) || decisionFor(progress, card) !== null)
      .length,
    saved: cards.filter((card) => decisionFor(progress, card) === 'save').length,
    savedTitles: cards
      .filter((card) => decisionFor(progress, card) === 'save')
      .map((card) => card.item.title),
  };
}

export function loadProgress(store: KeyValueStore): TodayProgress | null {
  return readJson(store, TODAY_PROGRESS_KEY, storedProgressSchema);
}

export function saveProgress(store: KeyValueStore, progress: TodayProgress): void {
  writeJson(store, TODAY_PROGRESS_KEY, progress);
}

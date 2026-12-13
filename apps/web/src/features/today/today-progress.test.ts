import type { TodayCard } from '@learning-feed/shared';
import { batchFixtures, todayResponseFixtures } from '@learning-feed/shared/fixtures';
import { describe, expect, it } from 'vitest';
import { createMemoryStore } from '../../platform/storage.js';
import {
  applyCommand,
  isFinished,
  loadProgress,
  recordDone,
  standingOf,
  saveProgress,
  startProgress,
  summarise,
  type TodayProgress,
} from './today-progress.js';

const batchId = batchFixtures.today.id;
/** Five cards; the first is saved and the second skipped on the server. */
const cards = todayResponseFixtures.ready.cards;
const undecided: TodayCard[] = cards.map((card) => ({ ...card, decision: null }));

function idOf(index: number): string {
  const card = cards[index];
  if (card === undefined) {
    throw new Error(`No fixture card at index ${String(index)}`);
  }
  return card.item.id;
}

describe('startProgress', () => {
  it('starts on the first card the user has not decided on', () => {
    expect(startProgress(batchId, cards, null).cursor).toBe(2);
  });

  it('starts finished when every card is already decided', () => {
    const decided: TodayCard[] = cards.map((card) => ({ ...card, decision: 'skip' }));

    expect(isFinished(startProgress(batchId, decided, null), decided)).toBe(true);
  });

  it("continues from this device's stored progress for the same batch", () => {
    const stored: TodayProgress = {
      batchId,
      cursor: 4,
      decisions: {},
      seenItemIds: [],
      doneItemIds: [],
    };

    expect(startProgress(batchId, cards, stored).cursor).toBe(4);
  });

  it('ignores stored progress from another batch', () => {
    const stored: TodayProgress = {
      batchId: batchFixtures.fullTen.id,
      cursor: 4,
      decisions: {},
      seenItemIds: [],
      doneItemIds: [],
    };

    expect(startProgress(batchId, undecided, stored).cursor).toBe(0);
  });
});

describe('applyCommand', () => {
  const start = startProgress(batchId, undecided, null);

  it('moves to the next card and counts the current one as read', () => {
    const next = applyCommand(start, undecided, { type: 'next' });

    expect(next.cursor).toBe(1);
    expect(next.seenItemIds).toEqual([idOf(0)]);
  });

  it('moves back but never before the first card', () => {
    const moved = applyCommand(start, undecided, { type: 'next' });

    expect(applyCommand(moved, undecided, { type: 'previous' }).cursor).toBe(0);
    expect(applyCommand(start, undecided, { type: 'previous' }).cursor).toBe(0);
  });

  it('records a decision on the current card and moves on', () => {
    const saved = applyCommand(start, undecided, { type: 'decide', decision: 'save' });

    expect(saved.decisions).toEqual({ [idOf(0)]: 'save' });
    expect(saved.cursor).toBe(1);
  });

  it('finishes after the last card, and nothing moves past the end', () => {
    const progress = undecided.reduce(
      (reached) => applyCommand(reached, undecided, { type: 'next' }),
      start,
    );

    expect(isFinished(progress, undecided)).toBe(true);
    expect(applyCommand(progress, undecided, { type: 'next' })).toBe(progress);
  });

  it('finishes early on request', () => {
    expect(isFinished(applyCommand(start, undecided, { type: 'finish' }), undecided)).toBe(true);
  });

  it('undoes a save: the card is undecided and on screen again', () => {
    const saved = applyCommand(start, undecided, { type: 'decide', decision: 'save' });
    const undone = applyCommand(saved, undecided, { type: 'undo_save', itemId: idOf(0) });

    expect(undone.decisions).toEqual({});
    expect(undone.cursor).toBe(0);
  });

  it('undoes a save made on the last card, after the batch finished', () => {
    const lastIndex = undecided.length - 1;
    const onLast: TodayProgress = { ...start, cursor: lastIndex };
    const saved = applyCommand(onLast, undecided, { type: 'decide', decision: 'save' });
    expect(isFinished(saved, undecided)).toBe(true);

    const undone = applyCommand(saved, undecided, { type: 'undo_save', itemId: idOf(lastIndex) });

    expect(undone.cursor).toBe(lastIndex);
    expect(isFinished(undone, undecided)).toBe(false);
  });

  it('leaves progress alone when undoing a card that was not saved here', () => {
    const skipped = applyCommand(start, undecided, { type: 'decide', decision: 'skip' });

    expect(applyCommand(skipped, undecided, { type: 'undo_save', itemId: idOf(0) })).toBe(skipped);
  });
});

describe('summarise', () => {
  it("counts cards read and saved, including the server's earlier decisions", () => {
    let progress = startProgress(batchId, cards, null);
    progress = applyCommand(progress, cards, { type: 'decide', decision: 'save' });
    progress = applyCommand(progress, cards, { type: 'next' });

    // Card 1 saved and card 2 skipped on the server; card 3 saved here; card 4 read.
    expect(summarise(progress, cards)).toEqual({
      read: 4,
      saved: 2,
      savedTitles: [cards[0]?.item.title, cards[2]?.item.title],
    });
  });

  it('lets a decision made here replace the server one', () => {
    const progress: TodayProgress = {
      batchId,
      cursor: 0,
      decisions: { [idOf(0)]: 'skip' },
      seenItemIds: [],
      doneItemIds: [],
    };

    expect(summarise(progress, cards).saved).toBe(0);
  });
});

describe('the batch stays readable all day (LF-68)', () => {
  it('goes back to the first card after the end, keeping every decision', () => {
    const decided = applyCommand(startProgress(batchId, undecided, null), undecided, {
      type: 'decide',
      decision: 'save',
    });
    const finished = applyCommand(decided, undecided, { type: 'finish' });

    const again = applyCommand(finished, undecided, { type: 'restart' });

    expect(again.cursor).toBe(0);
    expect(isFinished(again, undecided)).toBe(false);
    expect(again.decisions).toEqual(decided.decisions);
  });

  it('says where each card stands: Done first, then Saved, else Not done (LF-70)', () => {
    const [first, second, third, fourth] = undecided;
    if (!first || !second || !third || !fourth) throw new Error('fixture too short');
    const start = startProgress(batchId, undecided, null);

    expect(standingOf(start, first)).toBe('not_done');
    expect(standingOf(start, { ...first, opened: true })).toBe('not_done');
    expect(standingOf(start, { ...second, decision: 'save' })).toBe('saved');
    expect(standingOf(start, { ...third, decision: 'skip' })).toBe('not_done');
    expect(standingOf(start, { ...fourth, decision: 'save', done: true })).toBe('done');
  });

  it('shows a card finished in the reader as Done at once, for the same batch only', () => {
    const store = createMemoryStore();
    const [first] = undecided;
    if (!first) throw new Error('fixture too short');
    saveProgress(store, startProgress(batchId, undecided, null));

    recordDone(store, batchFixtures.fullTen.id, first.item.id);
    expect(loadProgress(store)?.doneItemIds).toEqual([]);

    recordDone(store, batchId, first.item.id);
    recordDone(store, batchId, first.item.id);
    const stored = loadProgress(store);
    expect(stored?.doneItemIds).toEqual([first.item.id]);
    expect(stored === null ? null : standingOf(stored, first)).toBe('done');
  });
});

describe('stored progress', () => {
  it('reads progress stored before LF-70, which has no done list', () => {
    const store = createMemoryStore();
    store.write(
      'lf.today-progress.v1',
      JSON.stringify({ batchId, cursor: 1, decisions: {}, seenItemIds: [] }),
    );

    expect(loadProgress(store)?.doneItemIds).toEqual([]);
  });

  it('survives a restart', () => {
    const store = createMemoryStore();
    const progress = applyCommand(startProgress(batchId, undecided, null), undecided, {
      type: 'decide',
      decision: 'skip',
    });

    saveProgress(store, progress);

    expect(loadProgress(store)).toEqual(progress);
  });
});

import {
  batchCardSchema,
  CARD_REASON_LABEL_MAX_CHARS,
  hasContiguousPositions,
} from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RankingCandidate } from './candidate.js';
import { RankingInputError } from './errors.js';
import { scoreCandidate } from './score.js';
import { fairShareCap, selectBatch } from './select-batch.js';
import {
  batchSizeArb,
  hoursFromNow,
  makeItem,
  makeSource,
  makeTopic,
  NOW,
  worldArb,
} from './test-arbitraries.js';

function candidate(n: number, source = makeSource(1), offsetHours = -1): RankingCandidate {
  return {
    item: makeItem(n, source, { publishedAt: hoursFromNow(offsetHours) }),
    source,
    tags: [],
  };
}

function countBy<T>(values: readonly T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
}

describe('fairShareCap', () => {
  it('lets a single source fill the whole batch', () => {
    expect(fairShareCap({ size: 10, sourceCount: 1 })).toBe(10);
  });

  it('splits the batch evenly between a few sources, rounding up', () => {
    expect(fairShareCap({ size: 10, sourceCount: 2 })).toBe(5);
    expect(fairShareCap({ size: 10, sourceCount: 3 })).toBe(4);
    expect(fairShareCap({ size: 20, sourceCount: 3 })).toBe(7);
  });

  it('never drops below 30% of the batch, so many sources cannot leave it short', () => {
    expect(fairShareCap({ size: 10, sourceCount: 4 })).toBe(3);
    expect(fairShareCap({ size: 10, sourceCount: 50 })).toBe(3);
    expect(fairShareCap({ size: 30, sourceCount: 50 })).toBe(9);
  });

  it('treats no sources like one', () => {
    expect(fairShareCap({ size: 20, sourceCount: 0 })).toBe(20);
  });
});

describe('selectBatch', () => {
  it('orders cards by score and numbers them from 1', () => {
    const heavy = makeSource(1, { weight: 5 });
    const light = makeSource(2, { weight: 1 });
    const cards = selectBatch({
      candidates: [candidate(1, light), candidate(2, heavy), candidate(3, heavy, -100)],
      topics: [],
      size: 10,
      now: NOW,
    });

    expect(cards.map((card) => [card.position, card.itemId])).toEqual([
      [1, makeItem(2, heavy).id],
      [2, makeItem(3, heavy).id],
      [3, makeItem(1, light).id],
    ]);
  });

  it('stops at the batch size even when more candidates exist', () => {
    const sources = [1, 2, 3, 4].map((n) => makeSource(n));
    const candidates = Array.from({ length: 40 }, (_, index) =>
      candidate(index + 1, sources[index % sources.length]),
    );
    expect(selectBatch({ candidates, topics: [], size: 10, now: NOW })).toHaveLength(10);
  });

  it('caps a dominant source at its fair share and fills the rest from others', () => {
    const loud = makeSource(1, { weight: 5 });
    const quiet = [2, 3, 4].map((n) => makeSource(n, { weight: 1 }));
    const candidates = [
      ...Array.from({ length: 20 }, (_, index) => candidate(index + 1, loud)),
      ...quiet.flatMap((source, s) =>
        Array.from({ length: 5 }, (_, index) => candidate(100 + s * 10 + index, source)),
      ),
    ];

    const cards = selectBatch({ candidates, topics: [], size: 10, now: NOW });
    const loudItems = new Set(candidates.filter((c) => c.source === loud).map((c) => c.item.id));

    expect(cards).toHaveLength(10);
    expect(cards.filter((card) => loudItems.has(card.itemId))).toHaveLength(3);
  });

  it('honours an explicit per-source cap and may leave the batch short', () => {
    const only = makeSource(1);
    const candidates = Array.from({ length: 8 }, (_, index) => candidate(index + 1, only));
    expect(
      selectBatch({ candidates, topics: [], size: 10, now: NOW, perSourceCap: 2 }),
    ).toHaveLength(2);
  });

  it('leaves out muted sources entirely', () => {
    const muted = makeSource(1, { weight: 5, muted: true });
    const open = makeSource(2, { weight: 1 });
    const cards = selectBatch({
      candidates: [candidate(1, muted), candidate(2, open)],
      topics: [],
      size: 10,
      now: NOW,
    });
    expect(cards.map((card) => card.itemId)).toEqual([makeItem(2, open).id]);
  });

  it('returns no cards for no candidates', () => {
    expect(selectBatch({ candidates: [], topics: [], size: 30, now: NOW })).toEqual([]);
  });

  it('breaks equal scores by newer first, then by item id', () => {
    const a = makeSource(1);
    const b = makeSource(2);
    const tied = [candidate(7, b), candidate(3, a), candidate(5, a)];
    const ids = selectBatch({ candidates: tied, topics: [], size: 10, now: NOW }).map(
      (card) => card.itemId,
    );
    expect(ids).toEqual([makeItem(3, a).id, makeItem(5, a).id, makeItem(7, b).id]);
  });

  it('uses the item kind as the card kind and carries the chip topic', () => {
    const topic = makeTopic(1);
    const source = makeSource(1, { topicIds: [topic.id] });
    const video: RankingCandidate = {
      item: makeItem(1, source, { kind: 'video' }),
      source,
      tags: [],
    };
    const [card] = selectBatch({ candidates: [video], topics: [topic], size: 10, now: NOW });
    expect(card?.kind).toBe('video');
    expect(card?.topicId).toBe(topic.id);
  });

  describe('reasons', () => {
    const topic = makeTopic(1, { name: 'Systems design', freshnessHalfLifeHours: 24 });

    function reasonFor(c: RankingCandidate, topics = [topic]) {
      const [card] = selectBatch({ candidates: [c], topics, size: 10, now: NOW });
      return card?.reason;
    }

    it('names a highly weighted source first', () => {
      const source = makeSource(1, { name: 'Example Blog', weight: 4, topicIds: [topic.id] });
      expect(reasonFor({ ...candidate(1, source), tags: ['systems design'] })).toEqual({
        code: 'high_source_weight',
        label: 'From Example Blog, a source you weighted high',
      });
    });

    it('names the topic when the item itself is about it', () => {
      const source = makeSource(1, { weight: 3 });
      expect(reasonFor({ ...candidate(1, source), tags: ['systems design'] })).toEqual({
        code: 'topic_match',
        label: 'About Systems design, one of your topics',
      });
    });

    it('calls a recent item new from its source', () => {
      const source = makeSource(1, { name: 'Example Blog', topicIds: [topic.id] });
      expect(reasonFor(candidate(1, source, -2))).toEqual({
        code: 'fresh_from_source',
        label: 'New from Example Blog',
      });
    });

    it('falls back to the filed topic for an older item', () => {
      const source = makeSource(1, { topicIds: [topic.id] });
      expect(reasonFor(candidate(1, source, -48))).toEqual({
        code: 'topic_match',
        label: 'Filed under Systems design',
      });
    });

    it('falls back to the source for an older item with no topic', () => {
      const source = makeSource(1, { name: 'Example Blog' });
      expect(reasonFor(candidate(1, source, -24 * 10), [])).toEqual({
        code: 'fresh_from_source',
        label: 'From Example Blog, one of your sources',
      });
    });

    it('shortens a long source name so the label fits the card', () => {
      const source = makeSource(1, { name: 'N'.repeat(200), weight: 5 });
      const reason = reasonFor(candidate(1, source));
      expect(reason?.label.length).toBe(CARD_REASON_LABEL_MAX_CHARS);
      expect(reason?.label).toMatch(/^From N+…, a source you weighted high$/);
    });
  });

  describe('rejects input that would mix users or contradict itself', () => {
    it('rejects the same item twice', () => {
      const c = candidate(1);
      expect(() => selectBatch({ candidates: [c, c], topics: [], size: 10, now: NOW })).toThrow(
        RankingInputError,
      );
    });

    it('rejects an item paired with a source it does not come from', () => {
      const c = { ...candidate(1, makeSource(1)), source: makeSource(2) };
      expect(() => selectBatch({ candidates: [c], topics: [], size: 10, now: NOW })).toThrow(
        RankingInputError,
      );
    });

    it('rejects candidates or topics of another user', () => {
      const otherUser = '00000000-0000-4000-8000-000000000999';
      const foreignSource = makeSource(2, { userId: otherUser });
      expect(() =>
        selectBatch({
          candidates: [candidate(1), candidate(2, foreignSource)],
          topics: [],
          size: 10,
          now: NOW,
        }),
      ).toThrow(RankingInputError);
      expect(() =>
        selectBatch({
          candidates: [candidate(1)],
          topics: [makeTopic(1, { userId: otherUser })],
          size: 10,
          now: NOW,
        }),
      ).toThrow(RankingInputError);
    });

    it.each([0, -1, 1.5, Number.NaN])('rejects the per-source cap %d', (perSourceCap) => {
      expect(() =>
        selectBatch({ candidates: [candidate(1)], topics: [], size: 10, now: NOW, perSourceCap }),
      ).toThrow(RankingInputError);
    });
  });

  describe('properties', () => {
    it('never exceeds the requested size or any source cap, and yields valid cards', () => {
      fc.assert(
        fc.property(worldArb, batchSizeArb, ({ topics, candidates }, size) => {
          const cards = selectBatch({ candidates, topics, size, now: NOW });
          const sourceOf = new Map(candidates.map((c) => [c.item.id, c.source]));
          const eligibleSources = new Set(
            candidates.filter((c) => !c.source.muted).map((c) => c.source.id),
          );
          const cap = fairShareCap({ size, sourceCount: eligibleSources.size });
          const perSource = countBy(cards.map((card) => sourceOf.get(card.itemId)?.id));

          expect(cards.length).toBeLessThanOrEqual(size);
          expect(Math.max(0, ...perSource.values())).toBeLessThanOrEqual(cap);
          expect(cards.some((card) => sourceOf.get(card.itemId)?.muted === true)).toBe(false);
          expect(new Set(cards.map((card) => card.itemId)).size).toBe(cards.length);
          expect(hasContiguousPositions(cards)).toBe(true);
          for (const card of cards) {
            expect(batchCardSchema.safeParse(card).success).toBe(true);
          }
        }),
      );
    });

    it('fills the batch as far as the cap and the candidates allow', () => {
      fc.assert(
        fc.property(worldArb, batchSizeArb, ({ topics, candidates }, size) => {
          const eligible = candidates.filter((c) => !c.source.muted);
          const perSource = countBy(eligible.map((c) => c.source.id));
          const cap = fairShareCap({ size, sourceCount: perSource.size });
          const reachable = [...perSource.values()].reduce((sum, n) => sum + Math.min(n, cap), 0);
          const cards = selectBatch({ candidates, topics, size, now: NOW });
          return cards.length === Math.min(size, reachable);
        }),
      );
    });

    it('lists cards in non-increasing score order', () => {
      fc.assert(
        fc.property(worldArb, batchSizeArb, ({ topics, candidates }, size) => {
          const scores = selectBatch({ candidates, topics, size, now: NOW }).map((c) => c.score);
          return scores.every((score, index) => index === 0 || score <= (scores[index - 1] ?? 0));
        }),
      );
    });

    it('gives the same batch for the same input, in any input order', () => {
      fc.assert(
        fc.property(
          worldArb.chain((world) =>
            fc.tuple(
              fc.constant(world),
              fc.shuffledSubarray(world.candidates, {
                minLength: world.candidates.length,
                maxLength: world.candidates.length,
              }),
            ),
          ),
          batchSizeArb,
          ([{ topics, candidates }, shuffled], size) => {
            const first = selectBatch({ candidates, topics, size, now: NOW });
            const again = selectBatch({ candidates, topics, size, now: NOW });
            const reordered = selectBatch({ candidates: shuffled, topics, size, now: NOW });
            expect(again).toEqual(first);
            expect(reordered).toEqual(first);
          },
        ),
      );
    });

    it('never drops a candidate in favour of a lower-scored one from a source under its cap', () => {
      fc.assert(
        fc.property(worldArb, batchSizeArb, ({ topics, candidates }, size) => {
          const cards = selectBatch({ candidates, topics, size, now: NOW });
          if (cards.length < size) {
            return true;
          }
          const lowest = cards.at(-1)?.score ?? 0;
          const chosen = new Set(cards.map((card) => card.itemId));
          const eligible = candidates.filter((c) => !c.source.muted);
          const cap = fairShareCap({
            size,
            sourceCount: new Set(eligible.map((c) => c.source.id)).size,
          });
          const perSource = countBy(
            eligible.filter((c) => chosen.has(c.item.id)).map((c) => c.source.id),
          );
          const strongerLeftOut = eligible.filter(
            (c) =>
              !chosen.has(c.item.id) &&
              (perSource.get(c.source.id) ?? 0) < cap &&
              scoreCandidate(c, { topics, now: NOW }).score > lowest,
          );
          return strongerLeftOut.length === 0;
        }),
      );
    });
  });
});

import { SUBJECT_SLUGS, type ContentType, type SubjectSlug } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LESSONS_PER_BATCH_MAX,
  selectLibraryCards,
  type LibraryCandidate,
} from './select-library.js';

const DAY_MS = 86_400_000;
const START = new Date('2026-12-01T00:00:00Z').getTime();

let counter = 0;
function candidate(overrides: Partial<LibraryCandidate> = {}): LibraryCandidate {
  counter += 1;
  const n = String(counter).padStart(12, '0');
  return {
    contentItemId: `d0000000-0000-4000-8000-${n}`,
    versionId: `e0000000-0000-4000-8000-${n}`,
    type: 'card',
    subject: 'science',
    difficulty: 'beginner',
    title: `Card ${n}`,
    publishedAt: new Date(START + counter * DAY_MS),
    prerequisiteIds: [],
    ...overrides,
  };
}

const ids = (cards: readonly LibraryCandidate[]) => cards.map((card) => card.contentItemId);

describe('selectLibraryCards', () => {
  it('picks nothing from nothing', () => {
    expect(selectLibraryCards({ candidates: [], count: 10 })).toEqual([]);
  });

  it('picks at most the count asked for', () => {
    const candidates = Array.from({ length: 8 }, () => candidate());

    expect(selectLibraryCards({ candidates, count: 3 })).toHaveLength(3);
  });

  it('lets subjects take turns', () => {
    const science = [candidate({ subject: 'science' }), candidate({ subject: 'science' })];
    const tech = [candidate({ subject: 'technology' }), candidate({ subject: 'technology' })];

    const picked = selectLibraryCards({ candidates: [...science, ...tech], count: 4 });

    expect(picked.map((card) => card.subject)).toEqual([
      'science',
      'technology',
      'science',
      'technology',
    ]);
  });

  it('serves easier content first, then the longest-published', () => {
    const advanced = candidate({ difficulty: 'advanced' });
    const newerBeginner = candidate({ publishedAt: new Date(START + 50 * DAY_MS) });
    const olderBeginner = candidate({ publishedAt: new Date(START) });

    const picked = selectLibraryCards({
      candidates: [advanced, newerBeginner, olderBeginner],
      count: 3,
    });

    expect(ids(picked)).toEqual(ids([olderBeginner, newerBeginner, advanced]));
  });

  it('serves a prerequisite before the content that builds on it', () => {
    const basics = candidate({ difficulty: 'advanced' });
    const builds = candidate({ difficulty: 'beginner', prerequisiteIds: [basics.contentItemId] });

    expect(ids(selectLibraryCards({ candidates: [builds, basics], count: 2 }))).toEqual(
      ids([basics, builds]),
    );
  });

  it('holds back content whose prerequisite does not fit in the batch', () => {
    const basics = candidate({ difficulty: 'advanced' });
    const builds = candidate({ prerequisiteIds: [basics.contentItemId] });
    const other = candidate();

    expect(ids(selectLibraryCards({ candidates: [builds, basics, other], count: 1 }))).toEqual(
      ids([other]),
    );
  });

  it('serves content whose prerequisite was served on an earlier day', () => {
    const builds = candidate({ prerequisiteIds: ['d0000000-0000-4000-8000-999999999999'] });

    expect(selectLibraryCards({ candidates: [builds], count: 1 })).toEqual([builds]);
  });

  it(`serves at most ${String(LESSONS_PER_BATCH_MAX)} lesson a day`, () => {
    const lessons = [candidate({ type: 'lesson' }), candidate({ type: 'lesson' })];
    const card = candidate();

    const picked = selectLibraryCards({ candidates: [...lessons, card], count: 3 });

    expect(picked.filter((pick) => pick.type === 'lesson')).toHaveLength(LESSONS_PER_BATCH_MAX);
    expect(picked).toContain(card);
  });

  describe('for any candidates', () => {
    const candidateArb = fc
      .record({
        subject: fc.constantFrom<SubjectSlug>(...SUBJECT_SLUGS),
        type: fc.constantFrom<ContentType>('card', 'lesson'),
        difficulty: fc.constantFrom('beginner', 'intermediate', 'advanced' as const),
        day: fc.integer({ min: 0, max: 60 }),
      })
      .map(({ day, ...fields }) =>
        candidate({ ...fields, publishedAt: new Date(START + day * DAY_MS) }),
      );
    /** Candidates where some build on earlier ones in the list. */
    const worldArb = fc.array(fc.tuple(candidateArb, fc.nat()), { maxLength: 40 }).map((pairs) =>
      pairs.map(([item], index) => {
        const earlier = pairs[(pairs[index]?.[1] ?? 0) % Math.max(index, 1)]?.[0];
        return index > 0 && index % 3 === 0 && earlier !== undefined
          ? { ...item, prerequisiteIds: [earlier.contentItemId] }
          : item;
      }),
    );
    const countArb = fc.integer({ min: 0, max: 30 });

    it('never repeats, never exceeds the count or the lesson limit, and keeps prerequisites first', () => {
      fc.assert(
        fc.property(worldArb, countArb, (candidates, count) => {
          const picked = selectLibraryCards({ candidates, count });
          const pickedIds = ids(picked);
          const offered = new Set(ids(candidates));

          expect(new Set(pickedIds).size).toBe(pickedIds.length);
          expect(picked.length).toBeLessThanOrEqual(count);
          expect(picked.filter((pick) => pick.type === 'lesson').length).toBeLessThanOrEqual(
            LESSONS_PER_BATCH_MAX,
          );
          picked.forEach((pick, position) => {
            for (const prerequisite of pick.prerequisiteIds) {
              if (!offered.has(prerequisite)) continue;
              const at = pickedIds.indexOf(prerequisite);
              expect(at).toBeGreaterThanOrEqual(0);
              expect(at).toBeLessThan(position);
            }
          });
        }),
      );
    });

    it('fills the batch while any card is free to serve', () => {
      fc.assert(
        fc.property(fc.array(candidateArb, { maxLength: 40 }), countArb, (all, count) => {
          const cards = all.filter((item) => item.type === 'card');
          const picked = selectLibraryCards({ candidates: cards, count });

          expect(picked).toHaveLength(Math.min(count, cards.length));
        }),
      );
    });
  });
});

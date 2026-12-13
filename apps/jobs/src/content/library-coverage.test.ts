import { addBacklogItem, newId, type Database } from '@learning-feed/db';
import { createTestDatabase, insertTestPublishedContent } from '@learning-feed/db/testing';
import { SUBJECTS } from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import fc from 'fast-check';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  libraryCoverage,
  loadCoverageFacts,
  SUBJECT_GATE_CARDS,
  SUBJECT_GATE_LESSONS,
  type CoverageFact,
} from './library-coverage.js';

function fact(overrides: Partial<CoverageFact> = {}): CoverageFact {
  return {
    subject: 'science',
    concept: 'Seasons',
    type: 'card',
    status: 'published',
    hasDraft: false,
    hasVersion: true,
    ...overrides,
  };
}

const times = (count: number, made: CoverageFact) => Array.from({ length: count }, () => made);

describe('libraryCoverage (LF-74)', () => {
  it('counts published cards and lessons, waiting drafts and backlog; archived counts nowhere', () => {
    const report = libraryCoverage([
      fact(),
      fact({ type: 'lesson' }),
      fact({ status: 'draft', hasDraft: true }),
      fact({ status: 'in_review', hasDraft: true }),
      fact({ status: 'draft', hasVersion: false }),
      fact({ status: 'archived' }),
      fact({ concept: 'Tides', status: 'draft', hasVersion: false }),
    ]);

    expect(report.subjects.find((row) => row.subject === 'science')).toMatchObject({
      publishedCards: 1,
      publishedLessons: 1,
      waiting: 2,
      backlog: 2,
      meetsGate: false,
    });
    expect(report.concepts).toEqual([
      {
        subject: 'science',
        concept: 'Seasons',
        publishedCards: 1,
        publishedLessons: 1,
        waiting: 2,
        backlog: 1,
      },
      {
        subject: 'science',
        concept: 'Tides',
        publishedCards: 0,
        publishedLessons: 0,
        waiting: 0,
        backlog: 1,
      },
    ]);
  });

  it('lists every subject in catalogue order, even with nothing yet', () => {
    expect(libraryCoverage([]).subjects.map((row) => row.subject)).toEqual(
      SUBJECTS.map((subject) => subject.slug),
    );
  });

  it('opens the gate at 100 published cards and 10 lessons, not one short of either', () => {
    const atGate = [
      ...times(SUBJECT_GATE_CARDS, fact()),
      ...times(SUBJECT_GATE_LESSONS, fact({ type: 'lesson' })),
    ];
    const science = (facts: readonly CoverageFact[]) =>
      libraryCoverage(facts).subjects.find((row) => row.subject === 'science');

    expect(science(atGate)?.meetsGate).toBe(true);
    expect(science(atGate.slice(1))?.meetsGate).toBe(false);
    expect(science(atGate.slice(0, -1))?.meetsGate).toBe(false);
  });

  it('gives the days of new ideas at each pace: 3, 5 and 8 a day', () => {
    const science = libraryCoverage(times(110, fact())).subjects.find(
      (row) => row.subject === 'science',
    );

    expect(science?.daysAtPace).toEqual({ 5: 36, 10: 22, 15: 13 });
  });

  it('adds up: subject counts are the sum of their concepts (property)', () => {
    const facts = fc.array(
      fc.record({
        subject: fc.constantFrom(...SUBJECTS.map((subject) => subject.slug)),
        concept: fc.constantFrom('A', 'B', 'C'),
        type: fc.constantFrom('card' as const, 'lesson' as const),
        status: fc.constantFrom(
          'draft' as const,
          'in_review' as const,
          'published' as const,
          'archived' as const,
        ),
        hasDraft: fc.boolean(),
        hasVersion: fc.boolean(),
      }),
      { maxLength: 60 },
    );
    fc.assert(
      fc.property(facts, (generated) => {
        const report = libraryCoverage(generated);
        for (const subject of report.subjects) {
          const concepts = report.concepts.filter((row) => row.subject === subject.subject);
          for (const key of ['publishedCards', 'publishedLessons', 'waiting', 'backlog'] as const) {
            expect(subject[key]).toBe(concepts.reduce((sum, row) => sum + row[key], 0));
          }
        }
      }),
    );
  });
});

describe('loadCoverageFacts (LF-74)', () => {
  let db: Kysely<Database>;

  beforeEach(async () => {
    db = await createTestDatabase();
  });

  afterEach(async () => {
    await db.destroy();
  });

  async function backlog(concept: string) {
    const added = await addBacklogItem(db, {
      subject: 'psychology',
      subtopic: null,
      concept,
      type: 'card',
      difficulty: 'beginner',
      referenceUrls: ['https://example.org/a', 'https://example.org/b'],
    });
    if (!added.ok) throw new Error('The backlog item was not added');
    return added.item;
  }

  it('reads published content, drafts and backlog items as the report needs them', async () => {
    await insertTestPublishedContent(db, { subject: 'science', concept: 'Seasons' });
    await backlog('Habits');
    const drafted = await backlog('Procrastination');
    await db
      .insertInto('content_versions')
      .values({
        id: newId(),
        content_item_id: drafted.itemId,
        document: JSON.stringify(contentVersionFixtures.psychology.card.document),
        read_time_minutes: 1,
      })
      .execute();

    const report = libraryCoverage(await loadCoverageFacts(db));

    expect(report.concepts).toEqual([
      expect.objectContaining({ concept: 'Habits', backlog: 1, waiting: 0 }),
      expect.objectContaining({ concept: 'Procrastination', backlog: 0, waiting: 1 }),
      expect.objectContaining({ concept: 'Seasons', publishedCards: 1 }),
    ]);
  });
});

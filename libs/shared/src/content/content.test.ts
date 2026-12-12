import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  conceptFixtures,
  contentItemFixtures,
  contentRelationshipFixtures,
  contentSourceFixtures,
  contentVersionFixtures,
  draftContentVersionFixture,
} from '../fixtures/content.js';
import {
  CARD_WORDS_MAX,
  CARD_WORDS_MIN,
  LESSON_WORDS_MAX,
  LESSON_WORDS_MIN,
  READING_WORDS_PER_MINUTE,
  SUBJECT_SLUGS,
  cardBodySchema,
  cardDraftBodySchema,
  conceptSchema,
  contentDocumentSchema,
  contentItemSchema,
  contentRelationshipSchema,
  contentSourceSchema,
  contentVersionSchema,
  countWords,
  documentReadTimeMinutes,
  lessonBodySchema,
  lessonDraftBodySchema,
  quickCheckSchema,
  readTimeMinutes,
  type CardBody,
  type ContentDocument,
  type LessonBody,
} from './content.js';

const lesson = contentVersionFixtures.technology.lesson;
const card = cardBodyOf(contentVersionFixtures.technology.card.document);
const lessonBody = lessonBodyOf(lesson.document);

function cardBodyOf(document: ContentDocument): CardBody {
  if (document.type !== 'card') throw new Error('Expected a card fixture');
  return document.body;
}

function lessonBodyOf(document: ContentDocument): LessonBody {
  if (document.type !== 'lesson') throw new Error('Expected a lesson fixture');
  return document.body;
}

/** `n` words of filler text. */
function words(n: number): string {
  return Array.from({ length: n }, () => 'word').join(' ');
}

/** A card without reader blocks whose three counted parts hold `total` words between them. */
function cardWithWords(total: number): CardBody {
  return {
    learningObjective: card.learningObjective,
    explanation: words(total - 2),
    example: 'One',
    takeaway: 'Two',
  };
}

describe('content fixtures', () => {
  it('cover every starting subject with valid records', () => {
    for (const subject of SUBJECT_SLUGS) {
      expect(conceptSchema.parse(conceptFixtures[subject]).subject).toBe(subject);
      contentSourceSchema.parse(contentSourceFixtures[subject]);
      contentItemSchema.parse(contentItemFixtures[subject].card);
      contentItemSchema.parse(contentItemFixtures[subject].lesson);
      contentVersionSchema.parse(contentVersionFixtures[subject].card);
      contentVersionSchema.parse(contentVersionFixtures[subject].lesson);
      contentRelationshipSchema.parse(contentRelationshipFixtures[subject].cardToLesson);
      contentRelationshipSchema.parse(contentRelationshipFixtures[subject].lessonNeedsCard);
    }
  });

  it('include a valid unpublished draft', () => {
    expect(contentVersionSchema.parse(draftContentVersionFixture).version).toBeNull();
  });
});

describe('countWords and readTimeMinutes', () => {
  it('counts runs of non-space characters', () => {
    expect(countWords('  Compound   interest\nworks. ')).toBe(3);
    expect(countWords('')).toBe(0);
  });

  it('rounds reading time up and never goes below one minute', () => {
    expect(readTimeMinutes(0)).toBe(1);
    expect(readTimeMinutes(READING_WORDS_PER_MINUTE)).toBe(1);
    expect(readTimeMinutes(READING_WORDS_PER_MINUTE + 1)).toBe(2);
  });

  it('never gives less time for more words', () => {
    fc.assert(
      fc.property(fc.nat(100_000), fc.nat(100_000), (a, b) => {
        const [fewer, more] = a <= b ? [a, b] : [b, a];
        return readTimeMinutes(fewer) <= readTimeMinutes(more);
      }),
    );
  });
});

describe('cardBodySchema', () => {
  it.each([CARD_WORDS_MIN, CARD_WORDS_MAX])('accepts a card of %i words', (total) => {
    expect(cardBodySchema.safeParse(cardWithWords(total)).success).toBe(true);
  });

  it.each([CARD_WORDS_MIN - 1, CARD_WORDS_MAX + 1])('rejects a card of %i words', (total) => {
    expect(cardBodySchema.safeParse(cardWithWords(total)).success).toBe(false);
  });

  it('rejects a card with an empty takeaway', () => {
    expect(cardBodySchema.safeParse({ ...card, takeaway: '   ' }).success).toBe(false);
  });

  it('accepts a card published before the reader blocks, without them', () => {
    expect(cardBodySchema.safeParse(cardWithWords(CARD_WORDS_MIN)).success).toBe(true);
  });

  it('counts the key idea, why it matters and try it towards the card length', () => {
    const full = { ...cardWithWords(CARD_WORDS_MAX - 3), keyIdea: 'One', whyItMatters: 'Two' };
    expect(cardBodySchema.safeParse({ ...full, tryIt: 'Three' }).success).toBe(true);
    expect(cardBodySchema.safeParse({ ...full, tryIt: 'Three four' }).success).toBe(false);
  });
});

describe('cardDraftBodySchema', () => {
  it('accepts a card with every reader block', () => {
    expect(cardDraftBodySchema.safeParse(card).success).toBe(true);
  });

  it.each(['keyIdea', 'whyItMatters', 'tryIt', 'quickCheck'] as const)(
    'rejects a new card without %s',
    (block) => {
      const withoutBlock = Object.fromEntries(
        Object.entries(card).filter(([key]) => key !== block),
      );
      expect(cardDraftBodySchema.safeParse(withoutBlock).success).toBe(false);
    },
  );
});

describe('quickCheckSchema', () => {
  const check = { question: 'Which?', options: ['This', 'That'], answerIndex: 1 };

  it('accepts a question whose answer is one of its options', () => {
    expect(quickCheckSchema.safeParse(check).success).toBe(true);
  });

  it('rejects an answer that points past the options', () => {
    expect(quickCheckSchema.safeParse({ ...check, answerIndex: 2 }).success).toBe(false);
  });

  it('rejects repeated options and fewer than two', () => {
    expect(quickCheckSchema.safeParse({ ...check, options: ['This', 'This'] }).success).toBe(false);
    expect(
      quickCheckSchema.safeParse({ ...check, options: ['This'], answerIndex: 0 }).success,
    ).toBe(false);
  });
});

describe('lessonBodySchema', () => {
  function lessonWithWords(total: number): LessonBody {
    const perSection = Math.floor(total / 3);
    const last = total - 2 * perSection;
    return {
      ...lessonBody,
      sections: [perSection, perSection, last].map((n, index) => ({
        heading: `Part ${String(index + 1)}`,
        body: words(n),
      })),
    };
  }

  it.each([LESSON_WORDS_MIN, LESSON_WORDS_MAX])('accepts a lesson of %i words', (total) => {
    expect(lessonBodySchema.safeParse(lessonWithWords(total)).success).toBe(true);
  });

  it.each([LESSON_WORDS_MIN - 1, LESSON_WORDS_MAX + 1])('rejects a lesson of %i words', (total) => {
    expect(lessonBodySchema.safeParse(lessonWithWords(total)).success).toBe(false);
  });

  it('rejects a lesson with fewer than three sections', () => {
    const sections = [
      { heading: 'Only', body: words(LESSON_WORDS_MIN) },
      { heading: 'Two', body: 'sections' },
    ];
    expect(lessonBodySchema.safeParse({ ...lessonBody, sections }).success).toBe(false);
  });

  it('rejects a lesson without a question', () => {
    expect(lessonBodySchema.safeParse({ ...lessonBody, questions: [] }).success).toBe(false);
  });

  it('accepts a lesson published before the reader blocks, without them', () => {
    const { learningObjective, sections, questions } = lessonBody;
    expect(lessonBodySchema.safeParse({ learningObjective, sections, questions }).success).toBe(
      true,
    );
  });
});

describe('lessonDraftBodySchema', () => {
  it('accepts a lesson with every reader block', () => {
    expect(lessonDraftBodySchema.safeParse(lessonBody).success).toBe(true);
  });

  it.each(['keyIdea', 'tryIt', 'takeaway'] as const)('rejects a new lesson without %s', (block) => {
    const withoutBlock = Object.fromEntries(
      Object.entries(lessonBody).filter(([key]) => key !== block),
    );
    expect(lessonDraftBodySchema.safeParse(withoutBlock).success).toBe(false);
  });
});

describe('contentDocumentSchema', () => {
  it('rejects a lesson body labelled as a card', () => {
    const mislabelled = { type: 'card', title: 'Mislabelled', body: lessonBody };
    expect(contentDocumentSchema.safeParse(mislabelled).success).toBe(false);
  });

  it('derives a lesson read time of five to ten minutes', () => {
    const minutes = documentReadTimeMinutes(lesson.document);
    expect(minutes).toBeGreaterThanOrEqual(5);
    expect(minutes).toBeLessThanOrEqual(10);
  });
});

describe('contentVersionSchema', () => {
  const published = contentVersionFixtures.science.card;

  it('rejects a version number without a publication time', () => {
    expect(contentVersionSchema.safeParse({ ...published, publishedAt: null }).success).toBe(false);
  });

  it('rejects a claim citing a source the version does not list', () => {
    const claims = [{ ...published.claims[0], sourceId: contentSourceFixtures.psychology.id }];
    expect(contentVersionSchema.safeParse({ ...published, claims }).success).toBe(false);
  });

  it('rejects a reading time that does not match the words', () => {
    const readTimeMinutes = published.readTimeMinutes + 1;
    expect(contentVersionSchema.safeParse({ ...published, readTimeMinutes }).success).toBe(false);
  });

  it('rejects a source listed twice', () => {
    const sourceIds = [published.sourceIds[0], published.sourceIds[0]];
    expect(contentVersionSchema.safeParse({ ...published, sourceIds }).success).toBe(false);
  });

  it('rejects a quote too short to be checked', () => {
    const claims = [{ ...published.claims[0], quote: 'too short' }];
    expect(contentVersionSchema.safeParse({ ...published, claims }).success).toBe(false);
  });
});

describe('contentItemSchema', () => {
  it('rejects a published item without a published version', () => {
    const item = { ...contentItemFixtures.technology.card, publishedVersion: null };
    expect(contentItemSchema.safeParse(item).success).toBe(false);
  });

  it('accepts a draft item that was never published', () => {
    const item = {
      ...contentItemFixtures.technology.card,
      status: 'draft',
      publishedVersion: null,
    };
    expect(contentItemSchema.safeParse(item).success).toBe(true);
  });
});

describe('contentRelationshipSchema', () => {
  it('rejects an item linked to itself', () => {
    const id = contentItemFixtures.technology.card.id;
    expect(
      contentRelationshipSchema.safeParse({ fromId: id, toId: id, kind: 'related' }).success,
    ).toBe(false);
  });
});

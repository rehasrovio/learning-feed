import { z } from 'zod';
import {
  hasNoDuplicates,
  httpUrlSchema,
  idSchema,
  utcTimestampSchema,
} from '../common/primitives.js';

/**
 * Learning Feed's own content (decisions 0003 and 0004): short knowledge cards and deeper
 * lessons, written once into one shared library and served to many users. These schemas
 * are the single definition the API, the jobs and the web app share.
 */

// ---------------------------------------------------------------------------------------
// Subjects, difficulty, types and status
// ---------------------------------------------------------------------------------------

/** The four starting subjects (decision 0003). More are added as demand shows. */
export const SUBJECTS = [
  { slug: 'technology', name: 'Technology' },
  { slug: 'psychology', name: 'Psychology' },
  { slug: 'science', name: 'Science' },
  { slug: 'business-economics', name: 'Business and Economics' },
] as const;
export const SUBJECT_SLUGS = SUBJECTS.map((subject) => subject.slug) as [
  (typeof SUBJECTS)[number]['slug'],
  ...(typeof SUBJECTS)[number]['slug'][],
];
export const subjectSlugSchema = z.enum(SUBJECT_SLUGS);
export type SubjectSlug = z.infer<typeof subjectSlugSchema>;

export const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;
export const difficultySchema = z.enum(DIFFICULTIES);
export type Difficulty = z.infer<typeof difficultySchema>;

/** A card teaches one idea in a few minutes; a lesson explains a subject in depth. */
export const CONTENT_TYPES = ['card', 'lesson'] as const;
export const contentTypeSchema = z.enum(CONTENT_TYPES);
export type ContentType = z.infer<typeof contentTypeSchema>;

/**
 * Where an item is in the editorial workflow. Only `published` items ever reach readers;
 * `archived` items stay in the library for history but are never served again.
 */
export const CONTENT_STATUSES = ['draft', 'in_review', 'published', 'archived'] as const;
export const contentStatusSchema = z.enum(CONTENT_STATUSES);
export type ContentStatus = z.infer<typeof contentStatusSchema>;

// ---------------------------------------------------------------------------------------
// Length and reading time
// ---------------------------------------------------------------------------------------

/**
 * Average silent reading speed of adults for non-fiction, in words per minute
 * (Brysbaert, "How many words do we read per minute?", Journal of Memory and Language,
 * 2019: 238 wpm). Reading time is derived from this, never typed in by hand.
 */
export const READING_WORDS_PER_MINUTE = 238;

/** A card is 100–250 words: one idea, read in one to two minutes (decision 0003). */
export const CARD_WORDS_MIN = 100;
export const CARD_WORDS_MAX = 250;

/** A lesson takes 5–10 minutes to read, so 5 × 238 to 10 × 238 words. */
export const LESSON_READ_MINUTES_MIN = 5;
export const LESSON_READ_MINUTES_MAX = 10;
export const LESSON_WORDS_MIN = LESSON_READ_MINUTES_MIN * READING_WORDS_PER_MINUTE;
export const LESSON_WORDS_MAX = LESSON_READ_MINUTES_MAX * READING_WORDS_PER_MINUTE;

export const LESSON_SECTIONS_MIN = 3;
export const LESSON_SECTIONS_MAX = 8;
export const LESSON_QUESTIONS_MIN = 1;
export const LESSON_QUESTIONS_MAX = 5;

/** Words in `text`: runs of non-space characters. */
export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** Whole minutes needed to read `words` words, at least one. */
export function readTimeMinutes(words: number): number {
  return Math.max(1, Math.ceil(words / READING_WORDS_PER_MINUTE));
}

// ---------------------------------------------------------------------------------------
// Bodies
// ---------------------------------------------------------------------------------------

export const CONTENT_TITLE_MAX_CHARS = 120;
export const LEARNING_OBJECTIVE_MAX_CHARS = 200;
/** Generous upper bound on one text field; the word limits do the real work. */
const FIELD_MAX_CHARS = 20_000;

const titleSchema = z.string().trim().min(1).max(CONTENT_TITLE_MAX_CHARS);
const objectiveSchema = z.string().trim().min(1).max(LEARNING_OBJECTIVE_MAX_CHARS);
const textSchema = z.string().trim().min(1).max(FIELD_MAX_CHARS);

/** What the reader should be able to do or explain afterwards, in one sentence. */
export const learningObjectiveSchema = objectiveSchema;

// --- Reader blocks (LF-60) ---------------------------------------------------------------
//
// The reader shows semantic blocks: a Key idea, Why it matters, Try it, Remember this (the
// takeaway) and an optional Quick check. They are optional in a stored document, so every
// version published before them stays valid and reads as before; a new draft must have them
// (see `cardDraftBodySchema` and `lessonDraftBodySchema`).

/** The key idea in one or two sentences, shown in its own box. */
export const KEY_IDEA_MAX_CHARS = 240;
/** One small thing to do, now or today. */
export const TRY_IT_MAX_CHARS = 300;
export const QUICK_CHECK_QUESTION_MAX_CHARS = 200;
export const QUICK_CHECK_OPTION_MAX_CHARS = 120;
export const QUICK_CHECK_OPTIONS_MIN = 2;
export const QUICK_CHECK_OPTIONS_MAX = 4;

const keyIdeaSchema = z.string().trim().min(1).max(KEY_IDEA_MAX_CHARS);
const tryItSchema = z.string().trim().min(1).max(TRY_IT_MAX_CHARS);

/**
 * One multiple-choice question to check the idea landed. Optional for the reader and never
 * scored: picking an option shows whether it was right.
 */
export const quickCheckSchema = z
  .object({
    question: z.string().trim().min(1).max(QUICK_CHECK_QUESTION_MAX_CHARS),
    options: z
      .array(z.string().trim().min(1).max(QUICK_CHECK_OPTION_MAX_CHARS))
      .min(QUICK_CHECK_OPTIONS_MIN)
      .max(QUICK_CHECK_OPTIONS_MAX)
      .refine(hasNoDuplicates, 'Each option is different'),
    /** Position of the right option in `options`, from 0. */
    answerIndex: z.number().int().min(0),
  })
  .refine((check) => check.answerIndex < check.options.length, {
    error: 'The answer is one of the options',
    path: ['answerIndex'],
  });
export type QuickCheck = z.infer<typeof quickCheckSchema>;

/** The words of a card that count towards its length: everything the reader reads. */
export function cardWords(card: CardBody): number {
  return [
    card.explanation,
    card.example,
    card.takeaway,
    card.keyIdea ?? '',
    card.whyItMatters ?? '',
    card.tryIt ?? '',
  ].reduce((total, part) => total + countWords(part), 0);
}

const cardFields = {
  learningObjective: objectiveSchema,
  explanation: textSchema,
  example: textSchema,
  /** Shown as "Remember this". */
  takeaway: textSchema,
  keyIdea: keyIdeaSchema.optional(),
  whyItMatters: textSchema.optional(),
  tryIt: tryItSchema.optional(),
  quickCheck: quickCheckSchema.optional(),
};

const cardLengthRule = {
  check: (card: CardBody) => {
    const words = cardWords(card);
    return words >= CARD_WORDS_MIN && words <= CARD_WORDS_MAX;
  },
  params: {
    error: `A card has ${String(CARD_WORDS_MIN)}–${String(CARD_WORDS_MAX)} words`,
    path: ['explanation'],
  },
};

const cardObjectSchema = z.object(cardFields);
export type CardBody = z.infer<typeof cardObjectSchema>;
export const cardBodySchema = cardObjectSchema.refine(cardLengthRule.check, cardLengthRule.params);

/** A new card's body: the same, with every reader block written. */
export const cardDraftBodySchema = z
  .object({
    ...cardFields,
    keyIdea: keyIdeaSchema,
    whyItMatters: textSchema,
    tryIt: tryItSchema,
    quickCheck: quickCheckSchema,
  })
  .refine(cardLengthRule.check, cardLengthRule.params);
export type CardDraftBody = z.infer<typeof cardDraftBodySchema>;

export const lessonSectionSchema = z.object({
  heading: titleSchema,
  body: textSchema,
});
export type LessonSection = z.infer<typeof lessonSectionSchema>;

/** A question to check understanding. Answers are revealed on request, never scored. */
export const lessonQuestionSchema = z.object({
  question: textSchema,
  answer: textSchema,
});
export type LessonQuestion = z.infer<typeof lessonQuestionSchema>;

/**
 * The words of a lesson that count towards its reading time: its sections. The reader blocks
 * are a few sentences beside 1,200 or more words, so they are left out and the length
 * contract stays the section text.
 */
export function lessonWords(lesson: LessonBody): number {
  return lesson.sections.reduce((total, section) => total + countWords(section.body), 0);
}

const lessonFields = {
  learningObjective: objectiveSchema,
  sections: z.array(lessonSectionSchema).min(LESSON_SECTIONS_MIN).max(LESSON_SECTIONS_MAX),
  /** The lesson's quick check: questions whose answers are revealed on request. */
  questions: z.array(lessonQuestionSchema).min(LESSON_QUESTIONS_MIN).max(LESSON_QUESTIONS_MAX),
  /** Shown before the first section. */
  keyIdea: keyIdeaSchema.optional(),
  /** Shown with "Remember this" after the last section. */
  tryIt: tryItSchema.optional(),
  /** Shown as "Remember this" after the last section. */
  takeaway: textSchema.optional(),
};

const lessonLengthRule = {
  check: (lesson: LessonBody) => {
    const words = lessonWords(lesson);
    return words >= LESSON_WORDS_MIN && words <= LESSON_WORDS_MAX;
  },
  params: {
    error: `A lesson takes ${String(LESSON_READ_MINUTES_MIN)}–${String(LESSON_READ_MINUTES_MAX)} minutes to read (${String(LESSON_WORDS_MIN)}–${String(LESSON_WORDS_MAX)} words)`,
    path: ['sections'],
  },
};

const lessonObjectSchema = z.object(lessonFields);
export type LessonBody = z.infer<typeof lessonObjectSchema>;
export const lessonBodySchema = lessonObjectSchema.refine(
  lessonLengthRule.check,
  lessonLengthRule.params,
);

/** A new lesson's body: the same, with every reader block written. */
export const lessonDraftBodySchema = z
  .object({ ...lessonFields, keyIdea: keyIdeaSchema, tryIt: tryItSchema, takeaway: textSchema })
  .refine(lessonLengthRule.check, lessonLengthRule.params);
export type LessonDraftBody = z.infer<typeof lessonDraftBodySchema>;

/** A card or a lesson, told apart by `type`. */
export const contentDocumentSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('card'), title: titleSchema, body: cardBodySchema }),
  z.object({ type: z.literal('lesson'), title: titleSchema, body: lessonBodySchema }),
]);
export type ContentDocument = z.infer<typeof contentDocumentSchema>;

/** Reading time of a document, derived from its words. */
export function documentReadTimeMinutes(document: ContentDocument): number {
  const words = document.type === 'card' ? cardWords(document.body) : lessonWords(document.body);
  return readTimeMinutes(words);
}

// ---------------------------------------------------------------------------------------
// Sources and claims
// ---------------------------------------------------------------------------------------

export const SOURCE_TITLE_MAX_CHARS = 300;
export const PUBLISHER_MAX_CHARS = 120;
export const CLAIM_MAX_CHARS = 500;
/** A quote long enough to be checked in its source, short enough to stay a quote. */
export const CLAIM_QUOTE_MIN_CHARS = 20;
export const CLAIM_QUOTE_MAX_CHARS = 400;

/** A reference a draft is grounded in. Its extracted text is kept by the server only. */
export const contentSourceSchema = z.object({
  id: idSchema,
  url: httpUrlSchema,
  title: z.string().trim().min(1).max(SOURCE_TITLE_MAX_CHARS),
  publisher: z.string().trim().min(1).max(PUBLISHER_MAX_CHARS).nullable(),
  retrievedAt: utcTimestampSchema,
});
export type ContentSource = z.infer<typeof contentSourceSchema>;

/**
 * A factual statement in a draft, with the source it rests on and a verbatim quote from
 * that source. The automated checks look the quote up in the source's extracted text,
 * so grounding is checked against the source, not by asking another model.
 */
export const contentClaimSchema = z.object({
  text: z.string().trim().min(1).max(CLAIM_MAX_CHARS),
  sourceId: idSchema,
  quote: z.string().trim().min(CLAIM_QUOTE_MIN_CHARS).max(CLAIM_QUOTE_MAX_CHARS),
});
export type ContentClaim = z.infer<typeof contentClaimSchema>;

// ---------------------------------------------------------------------------------------
// Concepts, items, versions and relationships
// ---------------------------------------------------------------------------------------

export const CONCEPT_NAME_MAX_CHARS = 120;
export const SUBTOPIC_MAX_CHARS = 60;

/** One idea the library explains, within a subject. Unique per subject by name. */
export const conceptSchema = z.object({
  id: idSchema,
  subject: subjectSlugSchema,
  subtopic: z.string().trim().min(1).max(SUBTOPIC_MAX_CHARS).nullable(),
  name: z.string().trim().min(1).max(CONCEPT_NAME_MAX_CHARS),
  createdAt: utcTimestampSchema,
});
export type Concept = z.infer<typeof conceptSchema>;

/**
 * A piece of library content with a stable id across versions. `publishedVersion` is the
 * version readers are served, or `null` until the first approval.
 */
export const contentItemSchema = z
  .object({
    id: idSchema,
    type: contentTypeSchema,
    conceptId: idSchema,
    difficulty: difficultySchema,
    status: contentStatusSchema,
    publishedVersion: z.number().int().min(1).nullable(),
    createdAt: utcTimestampSchema,
    updatedAt: utcTimestampSchema,
  })
  .refine((item) => item.status !== 'published' || item.publishedVersion !== null, {
    error: 'A published item has a published version',
    path: ['publishedVersion'],
  });
export type ContentItem = z.infer<typeof contentItemSchema>;

export const CONTENT_SOURCES_MIN = 1;
export const CONTENT_SOURCES_MAX = 5;

/**
 * One version of an item's text. A draft has `version: null`; approving it assigns the
 * next version number and `publishedAt`, after which it never changes (decision 0004).
 */
export const contentVersionSchema = z
  .object({
    id: idSchema,
    contentItemId: idSchema,
    version: z.number().int().min(1).nullable(),
    document: contentDocumentSchema,
    sourceIds: z
      .array(idSchema)
      .min(CONTENT_SOURCES_MIN)
      .max(CONTENT_SOURCES_MAX)
      .refine(hasNoDuplicates, 'A source is listed once'),
    claims: z.array(contentClaimSchema),
    readTimeMinutes: z.number().int().min(1),
    createdAt: utcTimestampSchema,
    publishedAt: utcTimestampSchema.nullable(),
  })
  .refine((v) => (v.version === null) === (v.publishedAt === null), {
    error: 'A version number and a publication time are set together',
    path: ['publishedAt'],
  })
  .refine((v) => v.claims.every((claim) => v.sourceIds.includes(claim.sourceId)), {
    error: 'Every claim cites one of the version’s sources',
    path: ['claims'],
  })
  .refine((v) => v.readTimeMinutes === documentReadTimeMinutes(v.document), {
    error: 'Reading time is derived from the words',
    path: ['readTimeMinutes'],
  });
export type ContentVersion = z.infer<typeof contentVersionSchema>;

/** `prerequisite`: read `toId` before `fromId`. `related`: worth reading together. */
export const CONTENT_RELATIONSHIP_KINDS = ['related', 'prerequisite'] as const;
export const contentRelationshipKindSchema = z.enum(CONTENT_RELATIONSHIP_KINDS);
export type ContentRelationshipKind = z.infer<typeof contentRelationshipKindSchema>;

export const contentRelationshipSchema = z
  .object({
    fromId: idSchema,
    toId: idSchema,
    kind: contentRelationshipKindSchema,
  })
  .refine((link) => link.fromId !== link.toId, {
    error: 'An item cannot be linked to itself',
    path: ['toId'],
  });
export type ContentRelationship = z.infer<typeof contentRelationshipSchema>;

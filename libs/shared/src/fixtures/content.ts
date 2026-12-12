import {
  LESSON_WORDS_MIN,
  countWords,
  documentReadTimeMinutes,
  type CardDraftBody,
  type Concept,
  type ContentDocument,
  type ContentItem,
  type ContentRelationship,
  type ContentSource,
  type ContentVersion,
  type LessonDraftBody,
  type SubjectSlug,
} from '../content/content.js';
import { coverSchema, type Cover } from '../content/cover.js';
import type { ContentDetail, ContentSummary } from '../content/content-api.js';
import { fixtureId } from './domain.js';

/**
 * Example library content: one concept, card and lesson per starting subject. Card text is
 * real. Lessons must be 5–10 minutes long, so each section repeats its paragraph to reach
 * that length; the repetition is a fixture shortcut, not the editorial standard.
 */

const CREATED_AT = '2026-12-01T09:00:00Z';
const PUBLISHED_AT = '2026-12-02T09:00:00Z';

interface SubjectExample {
  readonly subject: SubjectSlug;
  readonly n: number;
  readonly concept: string;
  readonly subtopic: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly publisher: string;
  readonly cardTitle: string;
  readonly card: CardDraftBody;
  readonly lessonTitle: string;
  readonly lessonObjective: string;
  readonly lessonParagraphs: readonly [string, string, string];
  readonly quote: string;
}

const EXAMPLES = {
  technology: {
    subject: 'technology',
    n: 1,
    concept: 'Database indexes',
    subtopic: 'Databases',
    sourceUrl: 'https://www.postgresql.org/docs/current/indexes-intro.html',
    sourceTitle: 'Indexes: Introduction',
    publisher: 'PostgreSQL Documentation',
    cardTitle: 'Why a database index makes lookups fast',
    card: {
      learningObjective: 'Explain why an index turns a full table scan into a short search.',
      explanation:
        'Without an index, a database answering "find the order with id 42" has to read every row and compare it, which gets slower as the table grows. An index is a separate, sorted structure, usually a B-tree, that maps a column value to where its rows live. Because it is sorted, the database can jump through a few levels of the tree instead of reading everything.',
      example:
        'A table of ten million orders might need ten million comparisons without an index. A B-tree index on the id column finds the row in roughly four or five page reads, because each level of the tree narrows the search by hundreds of entries.',
      takeaway:
        'Indexes trade extra storage and slower writes for much faster reads, so add them for the columns you filter and join on most.',
      keyIdea: 'A sorted index lets the database jump to a row instead of reading every row.',
      whyItMatters:
        'Most slow pages in an app come down to a query reading far more rows than it needs.',
      tryIt: 'Ask your database to explain one slow query and look for a full table scan.',
      quickCheck: {
        question: 'What does an index cost?',
        options: ['Nothing at all', 'Extra storage and slower writes'],
        answerIndex: 1,
      },
    },
    lessonTitle: 'How databases find data quickly',
    lessonObjective: 'Understand how indexes, query plans and their costs fit together.',
    lessonParagraphs: [
      'A database stores rows in pages on disk, and a query without help has to read those pages one by one until it has checked every row.',
      'An index keeps a sorted copy of one or more columns with pointers back to the rows, so the database can search it in a handful of steps.',
      'Every index must be updated when rows change, which is why a table with many indexes writes more slowly and why indexes are chosen with care.',
    ],
    quote: 'An index allows the database server to find and retrieve specific rows much faster',
  },
  psychology: {
    subject: 'psychology',
    n: 2,
    concept: 'Procrastination',
    subtopic: 'Behaviour',
    sourceUrl: 'https://www.apa.org/topics/procrastination',
    sourceTitle: 'Procrastination',
    publisher: 'American Psychological Association',
    cardTitle: 'Why we put off things that matter',
    card: {
      learningObjective: 'Explain procrastination as a way of managing feelings, not time.',
      explanation:
        'Procrastination is usually described as poor time management, but research suggests it is closer to mood repair. When a task feels boring, difficult or threatening, putting it off brings quick relief from that feeling. The relief rewards the delay, so the habit grows, even though the task and the stress around it are still waiting.',
      example:
        'Someone avoids starting a report because a blank page makes them anxious. Checking email feels better for a moment. The deadline gets closer, the anxiety grows, and the next attempt to start feels even worse than the first.',
      takeaway:
        'Making the first step smaller and less threatening often helps more than a stricter schedule, because it changes the feeling that drives the delay.',
      keyIdea:
        'Putting a task off repairs a bad mood for a moment, and that relief feeds the habit.',
      whyItMatters:
        'Treating delay as a feeling to manage, not a lack of discipline, points to fixes that work.',
      tryIt: 'Pick a task you are avoiding and do only its first two minutes.',
      quickCheck: {
        question: 'What does delaying a dreaded task bring?',
        options: ['Quick relief from a bad feeling', 'A better plan for the task'],
        answerIndex: 0,
      },
    },
    lessonTitle: 'The psychology of procrastination',
    lessonObjective: 'Understand why people delay important tasks and what helps.',
    lessonParagraphs: [
      'People tend to delay tasks that feel unpleasant, and the short relief they get from avoiding the task makes delaying again more likely.',
      'Rewards that arrive now usually feel larger than rewards that arrive later, which makes distractions easy to choose over long-term goals.',
      'Breaking work into small, concrete first steps lowers the emotional cost of starting and is one of the most reliable ways to begin.',
    ],
    quote: 'procrastination is a failure of self-regulation rather than poor time management',
  },
  science: {
    subject: 'science',
    n: 3,
    concept: 'Seasons',
    subtopic: 'Earth science',
    sourceUrl: 'https://spaceplace.nasa.gov/seasons/',
    sourceTitle: 'What Causes the Seasons?',
    publisher: 'NASA Space Place',
    cardTitle: 'Seasons come from tilt, not distance',
    card: {
      learningObjective: 'Explain why the Earth has seasons.',
      explanation:
        'Many people think summer happens when the Earth is closer to the Sun. In fact, the Earth is closest to the Sun in early January, during winter in the northern hemisphere. Seasons happen because the Earth spins on an axis tilted about 23.5 degrees, so for part of the year each hemisphere leans towards the Sun and receives more direct sunlight for longer each day.',
      example:
        'In June the northern hemisphere leans towards the Sun: days are long and sunlight arrives steeply, so it is summer in Europe. At the same moment Australia leans away, gets shorter days and lower sunlight, and has winter.',
      takeaway:
        'The angle and duration of sunlight, set by the tilt, matter far more for temperature than the small change in distance.',
      keyIdea: 'The tilt of the Earth, not its distance from the Sun, makes the seasons.',
      whyItMatters: 'It explains why the two hemispheres have opposite seasons at the same time.',
      tryIt: 'Note when the Sun sets today, and again in a month.',
      quickCheck: {
        question: 'When is the Earth closest to the Sun?',
        options: ['In July', 'In early January'],
        answerIndex: 1,
      },
    },
    lessonTitle: 'Why the Earth has seasons',
    lessonObjective: 'Understand how axial tilt shapes sunlight and temperature.',
    lessonParagraphs: [
      'The Earth turns on an axis that is tilted, and that tilt stays pointed the same way in space as the planet travels around the Sun.',
      'When a hemisphere leans towards the Sun, sunlight hits it more directly and for more hours, so the ground and air warm up more.',
      'The distance between the Earth and the Sun changes only slightly over a year, too little to explain the difference between summer and winter.',
    ],
    quote: 'Earth has seasons because its axis is tilted. Earth rotates on its axis',
  },
  'business-economics': {
    subject: 'business-economics',
    n: 4,
    concept: 'Compound interest',
    subtopic: 'Personal finance',
    sourceUrl:
      'https://www.investor.gov/financial-tools-calculators/calculators/compound-interest-calculator',
    sourceTitle: 'Compound Interest Calculator',
    publisher: 'U.S. Securities and Exchange Commission',
    cardTitle: 'Why compound interest is so powerful',
    card: {
      learningObjective: 'Explain how earning interest on interest makes growth speed up.',
      explanation:
        'With simple interest you earn the same amount every year on the money you first put in. With compound interest, the interest you earn is added to your balance, and next year you earn interest on that larger amount too. Each year the base grows, so the yearly gain grows with it, and time becomes the most important ingredient.',
      example:
        'Put 10,000 rupees in at 10% a year. After one year you have 11,000; after two, 12,100; after three, 13,310. Each year adds more than the one before, and after 25 years the balance is more than ten times the starting amount.',
      takeaway:
        'Starting early matters more than starting big, because compounding needs years to show its effect.',
      keyIdea: 'Interest earned on past interest makes each year add more than the year before.',
      whyItMatters: 'The same effect works against you on unpaid debt.',
      tryIt: 'Work out what one amount you save today could grow to in ten years.',
      quickCheck: {
        question: 'What matters most for compound growth?',
        options: ['Time', 'The starting amount', 'Checking the balance often'],
        answerIndex: 0,
      },
    },
    lessonTitle: 'Understanding compound growth',
    lessonObjective: 'Understand compound growth, its formula and what weakens it.',
    lessonParagraphs: [
      'Compound growth happens whenever gains are added back to the amount that produces the next gains, so the base keeps getting larger.',
      'The same idea explains why debts with compounding interest grow quickly when they are left unpaid, and why fees reduce long-term returns.',
      'Inflation works against compound growth, so the real return is roughly the interest rate minus the rate at which prices rise.',
    ],
    quote: 'Compound interest is the interest you earn on interest',
  },
} satisfies Record<SubjectSlug, SubjectExample>;

/** Builds one value per subject, keyed by subject. */
function perSubject<T>(build: (example: SubjectExample) => T): Record<SubjectSlug, T> {
  return {
    technology: build(EXAMPLES.technology),
    psychology: build(EXAMPLES.psychology),
    science: build(EXAMPLES.science),
    'business-economics': build(EXAMPLES['business-economics']),
  };
}

/** Times each paragraph is repeated so the lesson reaches the minimum length. */
function lessonRepeats(example: SubjectExample): number {
  const wordsPerRound = example.lessonParagraphs.reduce((sum, p) => sum + countWords(p), 0);
  return Math.ceil(LESSON_WORDS_MIN / wordsPerRound);
}

function lessonBody(example: SubjectExample): LessonDraftBody {
  const repeats = lessonRepeats(example);
  return {
    learningObjective: example.lessonObjective,
    sections: example.lessonParagraphs.map((paragraph, index) => ({
      heading: `Part ${String(index + 1)}`,
      body: Array.from({ length: repeats }, () => paragraph).join(' '),
    })),
    questions: [
      {
        question: `In one sentence, what is the key idea of "${example.lessonTitle}"?`,
        answer: example.lessonParagraphs[0],
      },
    ],
    keyIdea: example.card.keyIdea,
    tryIt: example.card.tryIt,
    takeaway: example.card.takeaway,
  };
}

function version(
  id: string,
  contentItemId: string,
  sourceId: string,
  document: ContentDocument,
  claimText: string,
  quote: string,
): ContentVersion {
  return {
    id,
    contentItemId,
    version: 1,
    document,
    sourceIds: [sourceId],
    claims: [{ text: claimText, sourceId, quote }],
    readTimeMinutes: documentReadTimeMinutes(document),
    createdAt: CREATED_AT,
    publishedAt: PUBLISHED_AT,
  };
}

/** Card items have odd numbers (2n − 1), lessons even (2n), for subject example n. */
const cardId = (n: number): string => fixtureId('content', 2 * n - 1);
const lessonId = (n: number): string => fixtureId('content', 2 * n);

export const conceptFixtures = perSubject((example): Concept => ({
  id: fixtureId('concept', example.n),
  subject: example.subject,
  subtopic: example.subtopic,
  name: example.concept,
  createdAt: CREATED_AT,
}));

export const contentSourceFixtures = perSubject((example): ContentSource => ({
  id: fixtureId('contentSource', example.n),
  url: example.sourceUrl,
  title: example.sourceTitle,
  publisher: example.publisher,
  retrievedAt: CREATED_AT,
}));

function item(id: string, type: 'card' | 'lesson', example: SubjectExample): ContentItem {
  return {
    id,
    type,
    conceptId: fixtureId('concept', example.n),
    difficulty: 'beginner',
    status: 'published',
    publishedVersion: 1,
    createdAt: CREATED_AT,
    updatedAt: PUBLISHED_AT,
  };
}

/** One published card and one published lesson per subject. */
export const contentItemFixtures = perSubject((example) => ({
  card: item(cardId(example.n), 'card', example),
  lesson: item(lessonId(example.n), 'lesson', example),
}));

/**
 * The science card's cover (LF-62): the Earth's tilted orbit around a warm Sun. Only that
 * card has one, so the app's subject covers are exercised by the others.
 */
export const seasonsCoverFixture: Cover = coverSchema.parse({
  motif: 'Tilted orbit',
  background: 'sage',
  shapes: [
    {
      shape: 'circle',
      cx: 140,
      cy: 120,
      r: 92,
      stroke: 'evergreen',
      opacity: 0.6,
      dash: [6, 8],
      motion: { type: 'spin', seconds: 48 },
    },
    {
      shape: 'circle',
      cx: 140,
      cy: 120,
      r: 22,
      fill: 'gold',
      motion: { type: 'breathe', seconds: 6 },
    },
    { shape: 'circle', cx: 232, cy: 120, r: 9, fill: 'evergreen' },
    { shape: 'line', x1: 226, y1: 106, x2: 238, y2: 134, stroke: 'ink', strokeWidth: 2 },
    { shape: 'circle', cx: 48, cy: 120, r: 9, stroke: 'evergreen', fill: 'paper' },
    {
      shape: 'line',
      x1: -20,
      y1: 214,
      x2: 300,
      y2: 214,
      stroke: 'mint',
      motion: { type: 'drift', seconds: 14, distance: 8 },
    },
  ],
});

function cardVersion(example: SubjectExample): ContentVersion {
  const document: ContentDocument = {
    type: 'card',
    title: example.cardTitle,
    body: example.card,
  };
  return version(
    fixtureId('contentVersion', 2 * example.n - 1),
    cardId(example.n),
    fixtureId('contentSource', example.n),
    document,
    example.cardTitle,
    example.quote,
  );
}

function lessonVersion(example: SubjectExample): ContentVersion {
  const document: ContentDocument = {
    type: 'lesson',
    title: example.lessonTitle,
    body: lessonBody(example),
  };
  return version(
    fixtureId('contentVersion', 2 * example.n),
    lessonId(example.n),
    fixtureId('contentSource', example.n),
    document,
    example.lessonParagraphs[0],
    example.quote,
  );
}

/** Version 1 of every item, keyed like `contentItemFixtures`. */
export const contentVersionFixtures = perSubject((example) => ({
  card: cardVersion(example),
  lesson: lessonVersion(example),
}));

/** Each card leads to its lesson; the lesson needs the card first. */
export const contentRelationshipFixtures = perSubject((example) => ({
  cardToLesson: {
    fromId: cardId(example.n),
    toId: lessonId(example.n),
    kind: 'related',
  } satisfies ContentRelationship,
  lessonNeedsCard: {
    fromId: lessonId(example.n),
    toId: cardId(example.n),
    kind: 'prerequisite',
  } satisfies ContentRelationship,
}));

/** A draft that has not been approved yet: no version number, no publication time. */
export const draftContentVersionFixture: ContentVersion = {
  ...cardVersion(EXAMPLES.technology),
  id: fixtureId('contentVersion', 100),
  version: null,
  publishedAt: null,
};

function summaryOf(
  example: SubjectExample,
  contentItem: ContentItem,
  contentVersion: ContentVersion,
): ContentSummary {
  const { document } = contentVersion;
  return {
    id: contentItem.id,
    type: contentItem.type,
    subject: example.subject,
    concept: example.concept,
    difficulty: contentItem.difficulty,
    title: document.title,
    learningObjective: document.body.learningObjective,
    readTimeMinutes: contentVersion.readTimeMinutes,
    version: 1,
    publishedAt: PUBLISHED_AT,
  };
}

/**
 * `GET /v1/content/:id` answers for every published fixture item: each card lists its
 * lesson as related, and each lesson lists its card as a prerequisite.
 */
export const contentDetailFixtures = perSubject((example) => {
  const cardItem = item(cardId(example.n), 'card', example);
  const lessonItem = item(lessonId(example.n), 'lesson', example);
  const card = cardVersion(example);
  const lesson = lessonVersion(example);
  const sources = [
    {
      id: fixtureId('contentSource', example.n),
      url: example.sourceUrl,
      title: example.sourceTitle,
      publisher: example.publisher,
      retrievedAt: CREATED_AT,
    },
  ];
  return {
    card: {
      ...summaryOf(example, cardItem, card),
      document: card.document,
      sources,
      related: [summaryOf(example, lessonItem, lesson)],
      prerequisites: [],
    } satisfies ContentDetail,
    lesson: {
      ...summaryOf(example, lessonItem, lesson),
      document: lesson.document,
      sources,
      related: [],
      prerequisites: [summaryOf(example, cardItem, card)],
    } satisfies ContentDetail,
  };
});

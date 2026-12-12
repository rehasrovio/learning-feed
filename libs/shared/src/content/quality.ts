import { z } from 'zod';
import {
  contentClaimSchema,
  contentDocumentSchema,
  type ContentDocument,
  type Difficulty,
} from './content.js';

/**
 * Automated checks run on every draft before an editor sees it (LF-40). Every check is
 * a pure function of the draft and the text it was grounded in, so running them again
 * on the same input gives the same result. Grounding is checked against the collected
 * source text, never by asking another model.
 *
 * Severity:
 * - `blocking`: the draft goes back for regeneration and never reaches review;
 * - `warning`: shown to the editor;
 * - `flag`: shown to the editor as needing extra care.
 */

/** Bump when a check or threshold changes, so stored results say which rules made them. */
export const CONTENT_CHECKS_VERSION = 'checks-v2';

export const CHECK_NAMES = [
  'schema',
  'sources',
  'quotes',
  'duplicate',
  'readability',
  'sensitive_subject',
] as const;
export const checkNameSchema = z.enum(CHECK_NAMES);
export type CheckName = z.infer<typeof checkNameSchema>;

export const CHECK_SEVERITIES = ['blocking', 'warning', 'flag'] as const;
export const checkSeveritySchema = z.enum(CHECK_SEVERITIES);
export type CheckSeverity = z.infer<typeof checkSeveritySchema>;

export const checkResultSchema = z.object({
  name: checkNameSchema,
  severity: checkSeveritySchema,
  passed: z.boolean(),
  /** What was found, for the editor; empty when the check passed with nothing to say. */
  detail: z.string().max(1_000),
});
export type CheckResult = z.infer<typeof checkResultSchema>;

export const contentCheckReportSchema = z.object({
  version: z.string().min(1).max(40),
  /** `blocked` when any blocking check failed. */
  outcome: z.enum(['passed', 'blocked']),
  results: z.array(checkResultSchema).length(CHECK_NAMES.length),
});
export type ContentCheckReport = z.infer<typeof contentCheckReportSchema>;

/** A source as the checks see it: its id and the text collected from it. */
export interface CheckedSource {
  readonly id: string;
  readonly text: string;
}

/** Other library content the draft must not duplicate. */
export interface ExistingContent {
  readonly title: string;
  readonly concept: string;
}

export interface DraftUnderCheck {
  /** Unvalidated: the schema check validates it. */
  readonly document: unknown;
  readonly claims: unknown;
  readonly concept: string;
  readonly difficulty: Difficulty;
  /** The sources listed on the draft, with their collected text. */
  readonly sources: readonly CheckedSource[];
  /** Published and draft content of other items, archived excluded. */
  readonly existing: readonly ExistingContent[];
}

const DETAIL_MAX_CHARS = 1_000;

function result(
  name: CheckName,
  severity: CheckSeverity,
  problems: readonly string[],
): CheckResult {
  return {
    name,
    severity,
    passed: problems.length === 0,
    detail: problems.join('; ').slice(0, DETAIL_MAX_CHARS),
  };
}

// --- Quotes -------------------------------------------------------------------------

/** Typographic characters a model or a page may use for their plain equivalents. */
const TYPOGRAPHIC_EQUIVALENTS: readonly (readonly [RegExp, string])[] = [
  [/[‘’‚‛′]/g, "'"],
  [/[“”„‟″]/g, '"'],
  [/[‐-―−]/g, '-'],
  [/…/g, '...'],
];

/**
 * Text as compared for quotes: Unicode-compatible forms folded (NFKC), typographic
 * quotes and dashes made plain, lower case, and every run of whitespace one space. A
 * model copying a quote may change none of the words, but often changes these.
 */
export function normaliseForQuote(text: string): string {
  let normalised = text.normalize('NFKC');
  for (const [pattern, plain] of TYPOGRAPHIC_EQUIVALENTS) {
    normalised = normalised.replace(pattern, plain);
  }
  return normalised.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** True when `quote` appears in `source` once both are normalised. */
export function quoteAppearsIn(quote: string, source: string): boolean {
  const needle = normaliseForQuote(quote);
  return needle !== '' && normaliseForQuote(source).includes(needle);
}

// --- Similarity ---------------------------------------------------------------------

/** Words too common to tell two titles apart. */
const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'do',
  'does',
  'for',
  'from',
  'how',
  'in',
  'is',
  'it',
  'its',
  'of',
  'on',
  'or',
  'the',
  'to',
  'what',
  'why',
  'with',
  'you',
  'your',
]);

function contentWords(text: string): Set<string> {
  const words = normaliseForQuote(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => !STOP_WORDS.has(word)));
}

/**
 * Jaccard similarity of the content words of two texts, from 0 (no word shared) to 1
 * (the same words). Symmetric; two texts with no content words count as 0.
 */
export function textSimilarity(first: string, second: string): number {
  const a = contentWords(first);
  const b = contentWords(second);
  const union = new Set([...a, ...b]);
  if (union.size === 0) return 0;
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / union.size;
}

/**
 * Similarity at which a draft counts as a duplicate. "How vaccines train the immune
 * system" against "How vaccines train your immune system" scores 1 after stop words;
 * genuinely different titles about one subject ("Seasons and axial tilt" against
 * "Why the Moon has phases") score near 0. 0.75 leaves room for a reworded title while
 * letting distinct angles on a topic through.
 */
export const DUPLICATE_SIMILARITY_MIN = 0.75;

// --- Readability --------------------------------------------------------------------

/**
 * Vowel groups in a word, at least one: a common approximation of syllables. A silent
 * final "e" is dropped, except after a consonant in "-le" ("ta-ble").
 */
export function syllables(word: string): number {
  const lower = word.toLowerCase().replace(/[^a-z]/g, '');
  if (lower === '') return 0;
  const silentE = lower.length > 2 && !/[^aeiouy]le$/.test(lower);
  const trimmed = silentE ? lower.replace(/e$/, '') : lower;
  return Math.max(1, (trimmed.match(/[aeiouy]+/g) ?? []).length);
}

/**
 * Flesch–Kincaid grade level: 0.39 × words per sentence + 11.8 × syllables per word −
 * 15.59 (Kincaid et al., 1975, "Derivation of new readability formulas", Naval
 * Technical Training Command report 8-75). Roughly the US school grade needed to read it.
 */
export function fleschKincaidGrade(text: string): number {
  const words = text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) ?? [];
  if (words.length === 0) return 0;
  const sentences = Math.max(1, (text.match(/[.!?]+(?:\s|$)/g) ?? []).length);
  const totalSyllables = words.reduce((total, word) => total + syllables(word), 0);
  return 0.39 * (words.length / sentences) + 11.8 * (totalSyllables / words.length) - 15.59;
}

/**
 * Highest grade level that fits each difficulty. Grade 9 is the usual ceiling for
 * general-audience writing; 13 is first-year university. Advanced content is not capped.
 */
export const MAX_GRADE_BY_DIFFICULTY: Readonly<Record<Difficulty, number>> = {
  beginner: 9,
  intermediate: 13,
  advanced: Number.POSITIVE_INFINITY,
};

/** The prose of a document that a reader reads, as one text. */
export function documentProse(document: ContentDocument): string {
  const { body } = document;
  // A reader block is prose too (LF-60): readability and sensitive subjects cover it.
  const blocks = [body.keyIdea, body.tryIt, body.takeaway];
  if (document.type === 'card') {
    const { learningObjective, explanation, example, whyItMatters, quickCheck } = document.body;
    return [
      learningObjective,
      explanation,
      example,
      ...blocks,
      whyItMatters,
      quickCheck?.question,
      ...(quickCheck?.options ?? []),
    ]
      .filter((part) => part !== undefined)
      .join(' ');
  }
  return [
    document.body.learningObjective,
    ...document.body.sections.map((section) => section.body),
    ...blocks,
    ...document.body.questions.flatMap((question) => [question.question, question.answer]),
  ]
    .filter((part) => part !== undefined)
    .join(' ');
}

// --- Sensitive subjects -------------------------------------------------------------

/**
 * Words that suggest medical, legal or personal-finance advice, which a reader might act
 * on to their harm. A match is a flag for the editor to read with care, not a refusal:
 * explaining how vaccines work is fine, telling a reader what dose to take is not.
 */
const SENSITIVE_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['medical', /\b(diagnos\w*|dosage|dose|prescri\w+|medication|symptoms?|treatment|cure)\b/i],
  ['legal', /\b(lawsuit|sue|legal advice|liable|liability|contract law|attorney|lawyer)\b/i],
  [
    'personal finance',
    /\b(invest(ing|ment)?s?|stocks?|retirement|pension|mortgage|loan|debt|tax(es)?|crypto\w*)\b/i,
  ],
];

// --- The checks ---------------------------------------------------------------------

/** Runs every check on a draft. Pure: the same draft and sources give the same report. */
export function checkDraft(draft: DraftUnderCheck): ContentCheckReport {
  const document = contentDocumentSchema.safeParse(draft.document);
  const claims = z.array(contentClaimSchema).min(1).safeParse(draft.claims);

  const schemaProblems = [
    ...(document.success ? [] : document.error.issues.map((issue) => issue.message)),
    ...(claims.success ? [] : ['Claims: ' + claims.error.issues.map((i) => i.message).join(', ')]),
  ];

  const sourceById = new Map(draft.sources.map((source) => [source.id, source]));
  const sourceProblems: string[] = [];
  if (draft.sources.length === 0) sourceProblems.push('No source is listed');
  for (const source of draft.sources) {
    if (source.text.trim() === '') sourceProblems.push(`Source ${source.id} has no collected text`);
  }

  const quoteProblems: string[] = [];
  for (const [index, claim] of (claims.success ? claims.data : []).entries()) {
    const source = sourceById.get(claim.sourceId);
    if (source === undefined) {
      quoteProblems.push(`Claim ${String(index + 1)} cites a source that is not listed`);
    } else if (!quoteAppearsIn(claim.quote, source.text)) {
      quoteProblems.push(`Claim ${String(index + 1)}: quote not found in its source`);
    }
  }
  if (!claims.success) quoteProblems.push('Claims could not be read');

  const duplicateProblems: string[] = [];
  const readabilityProblems: string[] = [];
  const sensitiveFindings: string[] = [];
  if (document.success) {
    const own = `${draft.concept} ${document.data.title}`;
    for (const other of draft.existing) {
      const similarity = textSimilarity(own, `${other.concept} ${other.title}`);
      if (similarity >= DUPLICATE_SIMILARITY_MIN) {
        duplicateProblems.push(`Too similar to "${other.title}" (${similarity.toFixed(2)})`);
      }
    }

    const prose = documentProse(document.data);
    const grade = fleschKincaidGrade(prose);
    const maxGrade = MAX_GRADE_BY_DIFFICULTY[draft.difficulty];
    if (grade > maxGrade) {
      readabilityProblems.push(
        `Grade ${grade.toFixed(1)} is above ${String(maxGrade)} for ${draft.difficulty} readers`,
      );
    }

    const text = `${document.data.title} ${prose}`;
    for (const [subject, pattern] of SENSITIVE_PATTERNS) {
      const match = pattern.exec(text);
      if (match !== null) sensitiveFindings.push(`${subject} ("${match[0]}")`);
    }
  } else {
    duplicateProblems.push('Not checked: the document does not match the schema');
  }

  const results: CheckResult[] = [
    result('schema', 'blocking', schemaProblems),
    result('sources', 'blocking', sourceProblems),
    result('quotes', 'blocking', quoteProblems),
    result('duplicate', 'blocking', duplicateProblems),
    result('readability', 'warning', readabilityProblems),
    result('sensitive_subject', 'flag', sensitiveFindings),
  ];
  const blocked = results.some((check) => check.severity === 'blocking' && !check.passed);
  return contentCheckReportSchema.parse({
    version: CONTENT_CHECKS_VERSION,
    outcome: blocked ? 'blocked' : 'passed',
    results,
  });
}

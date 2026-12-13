import type { Database } from '@learning-feed/db';
import {
  IDEAS_PER_PACE,
  SUBJECTS,
  type ContentStatus,
  type ContentType,
  type PaceMinutes,
  type SubjectSlug,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';

/**
 * How deep the library is, per subject and concept (LF-74), against the launch gate agreed
 * on 2026-12-13: a subject is offered once it has `SUBJECT_GATE_CARDS` published cards and
 * `SUBJECT_GATE_LESSONS` published lessons, about a month of new ideas for a reader who
 * follows only that subject at the fastest pace. Computed in this one place.
 */
export const SUBJECT_GATE_CARDS = 100;
export const SUBJECT_GATE_LESSONS = 10;

/** Where one content item stands, from its status and whether it has a draft. */
export interface CoverageFact {
  readonly subject: SubjectSlug;
  readonly concept: string;
  readonly type: ContentType;
  readonly status: ContentStatus;
  /** It has a draft version (written, waiting for checks or an editor). */
  readonly hasDraft: boolean;
  /** It has any version at all; without one it is a backlog item not drafted yet. */
  readonly hasVersion: boolean;
}

export interface CoverageCounts {
  readonly publishedCards: number;
  readonly publishedLessons: number;
  /** Drafts written and not yet published. */
  readonly waiting: number;
  /** Backlog items not drafted yet. */
  readonly backlog: number;
}

export interface SubjectCoverage extends CoverageCounts {
  readonly subject: SubjectSlug;
  readonly meetsGate: boolean;
  /**
   * Days of new ideas for a reader who follows only this subject, at each pace (5, 10 and
   * 15 minutes, `PACE_MINUTES`), from what
   * is published (cards and lessons alike). Revisits and Unread stretch this further.
   */
  readonly daysAtPace: Readonly<Record<PaceMinutes, number>>;
}

export interface ConceptCoverage extends CoverageCounts {
  readonly subject: SubjectSlug;
  readonly concept: string;
}

export interface LibraryCoverage {
  /** Every subject in `SUBJECTS`, in that order, including ones with nothing yet. */
  readonly subjects: readonly SubjectCoverage[];
  /** Every concept with at least one item, by subject then name. */
  readonly concepts: readonly ConceptCoverage[];
}

const EMPTY: CoverageCounts = { publishedCards: 0, publishedLessons: 0, waiting: 0, backlog: 0 };

/** Adds one item to the counts. Archived items count nowhere. */
function add(counts: CoverageCounts, fact: CoverageFact): CoverageCounts {
  if (fact.status === 'published') {
    return fact.type === 'card'
      ? { ...counts, publishedCards: counts.publishedCards + 1 }
      : { ...counts, publishedLessons: counts.publishedLessons + 1 };
  }
  if (fact.status === 'archived') return counts;
  if (fact.hasDraft) return { ...counts, waiting: counts.waiting + 1 };
  if (!fact.hasVersion) return { ...counts, backlog: counts.backlog + 1 };
  return counts;
}

/** The coverage report from the facts. Pure, so the counts and the gate are tested directly. */
export function libraryCoverage(facts: readonly CoverageFact[]): LibraryCoverage {
  const bySubject = new Map<SubjectSlug, CoverageCounts>();
  const byConcept = new Map<string, ConceptCoverage>();
  for (const fact of facts) {
    bySubject.set(fact.subject, add(bySubject.get(fact.subject) ?? EMPTY, fact));
    const key = `${fact.subject}\u0000${fact.concept}`;
    const concept = byConcept.get(key) ?? {
      subject: fact.subject,
      concept: fact.concept,
      ...EMPTY,
    };
    byConcept.set(key, { ...concept, ...add(concept, fact) });
  }

  const subjects = SUBJECTS.map(({ slug }): SubjectCoverage => {
    const counts = bySubject.get(slug) ?? EMPTY;
    const published = counts.publishedCards + counts.publishedLessons;
    const days = (pace: PaceMinutes) => Math.floor(published / IDEAS_PER_PACE[pace]);
    const daysAtPace = { 5: days(5), 10: days(10), 15: days(15) };
    return {
      subject: slug,
      ...counts,
      meetsGate:
        counts.publishedCards >= SUBJECT_GATE_CARDS &&
        counts.publishedLessons >= SUBJECT_GATE_LESSONS,
      daysAtPace,
    };
  });
  const order = (slug: SubjectSlug) => SUBJECTS.findIndex((subject) => subject.slug === slug);
  const concepts = [...byConcept.values()].sort(
    (a, b) => order(a.subject) - order(b.subject) || a.concept.localeCompare(b.concept),
  );
  return { subjects, concepts };
}

/**
 * Reads one fact per content item: its subject, concept, type, status and whether it has a
 * draft or any version. Fine at library scale (thousands of items); read-only.
 */
export async function loadCoverageFacts(db: Kysely<Database>): Promise<CoverageFact[]> {
  const { rows } = await sql<{
    subject: SubjectSlug;
    concept: string;
    type: ContentType;
    status: ContentStatus;
    has_draft: boolean;
    has_version: boolean;
  }>`
    SELECT c.subject, c.name AS concept, ci.type, ci.status,
           EXISTS (SELECT 1 FROM content_versions v
                   WHERE v.content_item_id = ci.id AND v.version IS NULL) AS has_draft,
           EXISTS (SELECT 1 FROM content_versions v
                   WHERE v.content_item_id = ci.id) AS has_version
    FROM content_items ci
    JOIN concepts c ON c.id = ci.concept_id
  `.execute(db);
  return rows.map((row) => ({
    subject: row.subject,
    concept: row.concept,
    type: row.type,
    status: row.status,
    hasDraft: row.has_draft,
    hasVersion: row.has_version,
  }));
}

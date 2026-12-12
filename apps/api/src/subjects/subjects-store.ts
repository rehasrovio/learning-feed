import type { Database } from '@learning-feed/db';
import { SUBJECT_SLUGS, type SubjectSlug } from '@learning-feed/shared';
import type { Kysely } from 'kysely';

/**
 * The subjects a user follows (`user_subjects`, LF-45). Every query filters on the
 * user's id.
 */
export interface SubjectsStore {
  /** The followed subjects, in catalogue order. */
  read(userId: string): Promise<SubjectSlug[]>;
  /** Replaces the followed subjects with `subjects`, in one transaction. */
  replace(userId: string, subjects: readonly SubjectSlug[]): Promise<SubjectSlug[]>;
}

/** Catalogue order, so the answer does not depend on when each was followed. */
function inCatalogueOrder(subjects: readonly SubjectSlug[]): SubjectSlug[] {
  return SUBJECT_SLUGS.filter((slug) => subjects.includes(slug));
}

async function readFollowed(db: Kysely<Database>, userId: string): Promise<SubjectSlug[]> {
  const rows = await db
    .selectFrom('user_subjects')
    .select('subject')
    .where('user_id', '=', userId)
    .execute();
  return inCatalogueOrder(rows.map((row) => row.subject));
}

export function createSubjectsStore(db: Kysely<Database>): SubjectsStore {
  return {
    read: (userId) => readFollowed(db, userId),

    replace(userId, subjects) {
      return db.transaction().execute(async (trx) => {
        await trx.deleteFrom('user_subjects').where('user_id', '=', userId).execute();
        if (subjects.length > 0) {
          await trx
            .insertInto('user_subjects')
            .values(subjects.map((subject) => ({ user_id: userId, subject })))
            .execute();
        }
        return readFollowed(trx, userId);
      });
    },
  };
}

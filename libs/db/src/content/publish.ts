import type { Transaction } from 'kysely';
import { newId } from '../ids.js';
import type { Database } from '../schema.js';

/**
 * Publishing a draft as its item's next immutable version, shared by the Studio's approve
 * (an editor's decision, LF-41) and the drafting pipeline's automatic approval (LF-53), so
 * both publish the same way. The caller has already checked the draft and holds the
 * transaction; this only writes.
 */

export interface PublishDraftInput {
  readonly itemId: string;
  readonly draftId: string;
  /** The item's current published version, or null when it has never been published. */
  readonly publishedVersion: number | null;
  /** The editor who approved it, or null for an automatic approval. */
  readonly editorUserId: string | null;
  /** Kept on the review record; says why an automatic approval happened. */
  readonly note: string | null;
  readonly now: Date;
}

/** Publishes the draft and records the approval; returns the new version number. */
export async function publishDraft(
  trx: Transaction<Database>,
  input: PublishDraftInput,
): Promise<number> {
  const version = (input.publishedVersion ?? 0) + 1;
  await trx
    .updateTable('content_versions')
    .set({ version, published_at: input.now, review_state: null, regeneration_note: null })
    .where('id', '=', input.draftId)
    .execute();
  await trx
    .updateTable('content_items')
    .set({ status: 'published', published_version: version, updated_at: input.now })
    .where('id', '=', input.itemId)
    .execute();
  await trx
    .insertInto('content_reviews')
    .values({
      id: newId(),
      content_version_id: input.draftId,
      editor_user_id: input.editorUserId,
      decision: 'approved',
      note: input.note,
      created_at: input.now,
    })
    .execute();
  return version;
}

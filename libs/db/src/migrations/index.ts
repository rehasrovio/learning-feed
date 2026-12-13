import type { Migration } from 'kysely/migration';
import { initialSchema } from './20261204120000_initial_schema.js';
import { itemEnrichments } from './20261204160000_item_enrichments.js';
import { dailyBatches } from './20261204200000_daily_batches.js';
import { contentLibrary } from './20261210120000_content_library.js';
import { userRolesAndAudit } from './20261210130000_user_roles_and_audit.js';
import { contentReferences } from './20261210140000_content_references.js';
import { generationRunAttempts } from './20261210150000_generation_run_attempts.js';
import { contentVersionChecks } from './20261210160000_content_version_checks.js';
import { draftReviewState } from './20261210170000_draft_review_state.js';
import { libraryItemsAndFollowedSubjects } from './20261212120000_library_items_and_followed_subjects.js';
import { interactionDone } from './20261212150000_interaction_done.js';
import { interactionUnsave } from './20261212200000_interaction_unsave.js';
import { openSignIn } from './20261213090000_open_sign_in.js';
import { contentCovers } from './20261213120000_content_covers.js';
import { dailyPace } from './20261213150000_daily_pace.js';
import { interactionAnswer } from './20261213180000_interaction_answer.js';

/**
 * Every migration, keyed by its name: the UTC time it was written (`YYYYMMDDHHMMSS`) and
 * what it does. Kysely runs them in name order and records each one it has applied.
 *
 * Listed by hand rather than read from the folder so the jobs bundle carries them.
 * Never edit or rename a migration once it has run against Neon; add a new one.
 */
export const migrations: Readonly<Record<string, Migration>> = {
  '20261204120000_initial_schema': initialSchema,
  '20261204160000_item_enrichments': itemEnrichments,
  '20261204200000_daily_batches': dailyBatches,
  '20261210120000_content_library': contentLibrary,
  '20261210130000_user_roles_and_audit': userRolesAndAudit,
  '20261210140000_content_references': contentReferences,
  '20261210150000_generation_run_attempts': generationRunAttempts,
  '20261210160000_content_version_checks': contentVersionChecks,
  '20261210170000_draft_review_state': draftReviewState,
  '20261212120000_library_items_and_followed_subjects': libraryItemsAndFollowedSubjects,
  '20261212150000_interaction_done': interactionDone,
  '20261212200000_interaction_unsave': interactionUnsave,
  '20261213090000_open_sign_in': openSignIn,
  '20261213120000_content_covers': contentCovers,
  '20261213150000_daily_pace': dailyPace,
  '20261213180000_interaction_answer': interactionAnswer,
};

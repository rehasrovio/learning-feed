import { newId, type Database } from '@learning-feed/db';
import type { ContentType } from '@learning-feed/shared';
import { contentVersionFixtures } from '@learning-feed/shared/fixtures';
import type { Kysely } from 'kysely';

/** Test-only: the text of every collected source a backlog item gets. */
export const SOURCE_TEXT =
  "Earth's axis is tilted about 23.5 degrees relative to its orbit, which is why the seasons change through the year. " +
  'When a hemisphere tilts towards the Sun, sunlight hits it more directly and days are longer.';

/** Test-only: words copied exactly from `SOURCE_TEXT`, so the quote check passes. */
export const QUOTE = "Earth's axis is tilted about 23.5 degrees relative to its orbit";

const RETRIEVED_AT = new Date('2026-12-10T12:00:00Z');

/**
 * Test-only: inserts a backlog item of `type` with one collected source and, when
 * `pending`, a second reference still waiting to be collected. Returns the item's id.
 */
export async function insertBacklogItem(
  db: Kysely<Database>,
  type: ContentType,
  { pending = false } = {},
): Promise<string> {
  const conceptId = newId();
  await db
    .insertInto('concepts')
    .values({
      id: conceptId,
      subject: 'science',
      subtopic: 'astronomy',
      name: `Seasons ${conceptId}`,
    })
    .execute();
  const itemId = newId();
  await db
    .insertInto('content_items')
    .values({ id: itemId, type, concept_id: conceptId, difficulty: 'beginner' })
    .execute();
  const sourceId = newId();
  await db
    .insertInto('content_sources')
    .values({
      id: sourceId,
      url: `https://example.org/seasons/${itemId}`,
      title: 'Seasons',
      publisher: 'example.org',
      retrieved_at: RETRIEVED_AT,
      extracted_text: SOURCE_TEXT,
      text_sha256: 'a'.repeat(64),
    })
    .execute();
  await db
    .insertInto('content_references')
    .values([
      {
        content_item_id: itemId,
        url: `https://example.org/seasons/${itemId}`,
        position: 1,
        status: 'collected',
        content_source_id: sourceId,
        attempts: 1,
      },
      ...(pending
        ? [{ content_item_id: itemId, url: 'https://example.org/later', position: 2 }]
        : []),
    ])
    .execute();
  return itemId;
}

/** Test-only: a valid draft answer for `type`, built from the shared fixtures. */
export function validDraft(type: ContentType, source = 'S1') {
  const { document } = contentVersionFixtures.science[type];
  return {
    title: document.title,
    body: document.body,
    claims: [{ text: 'The axis is tilted.', source, quote: QUOTE }],
  };
}

/**
 * Test-only: a draft of the item that an editor sent back for regeneration with `note`,
 * as it stands in the database. Drafts that pass the checks are published as they are
 * saved (LF-53), so a test that needs one still waiting writes it directly.
 */
export async function insertDraftSentBack(
  db: Kysely<Database>,
  itemId: string,
  type: ContentType,
  note: string,
): Promise<string> {
  const draftId = newId();
  const { document } = contentVersionFixtures.science[type];
  await db
    .insertInto('content_versions')
    .values({
      id: draftId,
      content_item_id: itemId,
      document: JSON.stringify(document),
      claims: JSON.stringify([]),
      read_time_minutes: 2,
      review_state: 'regeneration_requested',
      regeneration_note: note,
    })
    .execute();
  await db
    .insertInto('content_reviews')
    .values({
      id: newId(),
      content_version_id: draftId,
      editor_user_id: null,
      decision: 'regenerate',
      note,
    })
    .execute();
  return draftId;
}

/**
 * Test-only: publishes version 1 of the item as it was before the reader blocks (LF-60):
 * the fixture's document without them, with one claim on the item's collected source.
 * Returns the version's id.
 */
export async function insertPublishedWithoutReaderBlocks(
  db: Kysely<Database>,
  itemId: string,
  type: ContentType,
): Promise<string> {
  const { document } = contentVersionFixtures.science[type];
  // A card always had its takeaway; a lesson had none before LF-60.
  const body = Object.fromEntries(
    Object.entries(document.body).filter(
      ([field]) =>
        !['keyIdea', 'whyItMatters', 'tryIt', 'quickCheck'].includes(field) &&
        (field !== 'takeaway' || type === 'card'),
    ),
  );
  const source = await db
    .selectFrom('content_references')
    .select('content_source_id')
    .where('content_item_id', '=', itemId)
    .where('status', '=', 'collected')
    .executeTakeFirstOrThrow();
  const versionId = newId();
  await db
    .insertInto('content_versions')
    .values({
      id: versionId,
      content_item_id: itemId,
      document: JSON.stringify({ ...document, body }),
      claims: JSON.stringify([
        { text: 'The axis is tilted.', sourceId: source.content_source_id, quote: QUOTE },
      ]),
      read_time_minutes: 1,
    })
    .execute();
  await db
    .updateTable('content_versions')
    .set({ version: 1, published_at: new Date('2026-12-12T08:00:00Z'), review_state: null })
    .where('id', '=', versionId)
    .execute();
  await db
    .updateTable('content_items')
    .set({ status: 'published', published_version: 1 })
    .where('id', '=', itemId)
    .execute();
  return versionId;
}

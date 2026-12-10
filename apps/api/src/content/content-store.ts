import { isUniqueViolation, newId, type Database } from '@learning-feed/db';
import {
  CONTENT_SOURCES_MAX,
  CONTENT_SOURCES_MIN,
  conceptSchema,
  contentClaimSchema,
  contentDocumentSchema,
  contentItemSchema,
  contentSourceSchema,
  contentVersionSchema,
  documentReadTimeMinutes,
  type Concept,
  type ContentClaim,
  type ContentDocument,
  type ContentItem,
  type ContentSource,
  type ContentType,
  type ContentVersion,
  type Difficulty,
  type SubjectSlug,
} from '@learning-feed/shared';
import { createHash } from 'node:crypto';
import type { Kysely, Transaction } from 'kysely';
import { ConflictError, InvalidInputError, NotFoundError } from '../common/domain-errors.js';

/**
 * The shared content library on Postgres (decision 0004). These tables have no `user_id`;
 * callers decide who may reach which function (readers: published content only; editors:
 * drafts too). Every row read back is checked against the libs/shared schemas.
 */

export interface NewConcept {
  readonly subject: SubjectSlug;
  readonly subtopic: string | null;
  readonly name: string;
}

export interface NewContentItem {
  readonly type: ContentType;
  readonly conceptId: string;
  readonly difficulty: Difficulty;
}

export interface NewContentSource {
  readonly url: string;
  readonly title: string;
  readonly publisher: string | null;
  readonly retrievedAt: Date;
  readonly extractedText: string;
}

export interface DraftInput {
  readonly document: ContentDocument;
  readonly claims: readonly ContentClaim[];
  readonly sourceIds: readonly string[];
}

export interface PublishedContent {
  readonly item: ContentItem;
  readonly version: ContentVersion;
}

export interface ContentLibraryStore {
  /** Refuses a second concept of the same name in a subject (`ConflictError`). */
  createConcept(concept: NewConcept): Promise<Concept>;
  createItem(item: NewContentItem): Promise<ContentItem>;
  /** Stores a source once per URL; a second call with the same URL returns the first. */
  addSource(source: NewContentSource): Promise<ContentSource>;
  /** Creates the item's draft, or replaces the text of the one it already has. */
  saveDraft(itemId: string, draft: DraftInput): Promise<ContentVersion>;
  /**
   * Publishes a draft as the item's next version and serves it. Publishing a version
   * that is already published returns it unchanged, so a retried request is harmless.
   */
  publish(versionId: string, now: Date): Promise<ContentVersion>;
  /** The item and the version readers are served, or `undefined` if not published. */
  getPublished(itemId: string): Promise<PublishedContent | undefined>;
}

type VersionRow = Awaited<ReturnType<typeof selectVersion>>;

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function selectVersion(db: Kysely<Database>, versionId: string) {
  return db
    .selectFrom('content_versions')
    .selectAll()
    .where('id', '=', versionId)
    .executeTakeFirst();
}

async function sourceIdsOf(db: Kysely<Database>, versionId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('content_version_sources')
    .select('content_source_id')
    .where('content_version_id', '=', versionId)
    .orderBy('content_source_id')
    .execute();
  return rows.map((row) => row.content_source_id);
}

async function toVersion(
  db: Kysely<Database>,
  row: NonNullable<VersionRow>,
): Promise<ContentVersion> {
  return contentVersionSchema.parse({
    id: row.id,
    contentItemId: row.content_item_id,
    version: row.version,
    document: row.document,
    sourceIds: await sourceIdsOf(db, row.id),
    claims: row.claims,
    readTimeMinutes: row.read_time_minutes,
    createdAt: row.created_at.toISOString(),
    publishedAt: row.published_at?.toISOString() ?? null,
  });
}

function toItem(row: {
  id: string;
  type: ContentType;
  concept_id: string;
  difficulty: Difficulty;
  status: ContentItem['status'];
  published_version: number | null;
  created_at: Date;
  updated_at: Date;
}): ContentItem {
  return contentItemSchema.parse({
    id: row.id,
    type: row.type,
    conceptId: row.concept_id,
    difficulty: row.difficulty,
    status: row.status,
    publishedVersion: row.published_version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  });
}

/** Checks the draft against the shared schema and the item before it is stored. */
async function validDraft(
  trx: Transaction<Database>,
  itemId: string,
  draft: DraftInput,
): Promise<ContentDocument> {
  const item = await trx
    .selectFrom('content_items')
    .select(['type', 'status'])
    .where('id', '=', itemId)
    .forUpdate()
    .executeTakeFirst();
  if (item === undefined) throw new NotFoundError('content item');
  if (item.status === 'archived') throw new InvalidInputError('An archived item has no drafts.');
  const document = contentDocumentSchema.parse(draft.document);
  if (document.type !== item.type) {
    throw new InvalidInputError(`This item is a ${item.type}, not a ${document.type}.`);
  }
  if (
    draft.sourceIds.length < CONTENT_SOURCES_MIN ||
    draft.sourceIds.length > CONTENT_SOURCES_MAX
  ) {
    throw new InvalidInputError('A draft cites one to five sources.', {
      sourceIds: [`Between ${String(CONTENT_SOURCES_MIN)} and ${String(CONTENT_SOURCES_MAX)}`],
    });
  }
  const claims = contentClaimSchema.array().parse(draft.claims);
  if (claims.some((claim) => !draft.sourceIds.includes(claim.sourceId))) {
    throw new InvalidInputError('Every claim cites one of the draft’s sources.', {
      claims: ['Cites a source the draft does not list'],
    });
  }
  return document;
}

export function createContentLibraryStore(db: Kysely<Database>): ContentLibraryStore {
  return {
    async createConcept(concept) {
      try {
        const row = await db
          .insertInto('concepts')
          .values({
            id: newId(),
            subject: concept.subject,
            subtopic: concept.subtopic,
            name: concept.name,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return conceptSchema.parse({ ...row, createdAt: row.created_at.toISOString() });
      } catch (error) {
        if (isUniqueViolation(error, 'concepts_subject_name_unique')) {
          throw new ConflictError('This subject already has a concept with that name.', {
            name: ['Already exists in this subject'],
          });
        }
        throw error;
      }
    },

    async createItem(item) {
      const row = await db
        .insertInto('content_items')
        .values({
          id: newId(),
          type: item.type,
          concept_id: item.conceptId,
          difficulty: item.difficulty,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toItem(row);
    },

    async addSource(source) {
      await db
        .insertInto('content_sources')
        .values({
          id: newId(),
          url: source.url,
          title: source.title,
          publisher: source.publisher,
          retrieved_at: source.retrievedAt,
          extracted_text: source.extractedText,
          text_sha256: sha256(source.extractedText),
        })
        .onConflict((conflict) => conflict.column('url').doNothing())
        .execute();
      const row = await db
        .selectFrom('content_sources')
        .select(['id', 'url', 'title', 'publisher', 'retrieved_at'])
        .where('url', '=', source.url)
        .executeTakeFirstOrThrow();
      return contentSourceSchema.parse({
        id: row.id,
        url: row.url,
        title: row.title,
        publisher: row.publisher,
        retrievedAt: row.retrieved_at.toISOString(),
      });
    },

    async saveDraft(itemId, draft) {
      const versionId = await db.transaction().execute(async (trx) => {
        const document = await validDraft(trx, itemId, draft);
        const values = {
          document: JSON.stringify(document),
          claims: JSON.stringify(draft.claims),
          read_time_minutes: documentReadTimeMinutes(document),
        };
        const existing = await trx
          .selectFrom('content_versions')
          .select('id')
          .where('content_item_id', '=', itemId)
          .where('version', 'is', null)
          .executeTakeFirst();
        const id = existing?.id ?? newId();
        if (existing === undefined) {
          await trx
            .insertInto('content_versions')
            .values({ id, content_item_id: itemId, ...values })
            .execute();
        } else {
          await trx.updateTable('content_versions').set(values).where('id', '=', id).execute();
          await trx
            .deleteFrom('content_version_sources')
            .where('content_version_id', '=', id)
            .execute();
        }
        if (draft.sourceIds.length > 0) {
          await trx
            .insertInto('content_version_sources')
            .values(
              draft.sourceIds.map((sourceId) => ({
                content_version_id: id,
                content_source_id: sourceId,
              })),
            )
            .execute();
        }
        await trx
          .updateTable('content_items')
          .set({ updated_at: new Date() })
          .where('id', '=', itemId)
          .execute();
        return id;
      });
      const row = await selectVersion(db, versionId);
      if (row === undefined) throw new NotFoundError('content version');
      return toVersion(db, row);
    },

    async publish(versionId, now) {
      await db.transaction().execute(async (trx) => {
        const draft = await trx
          .selectFrom('content_versions')
          .select(['content_item_id', 'version'])
          .where('id', '=', versionId)
          .executeTakeFirst();
        if (draft === undefined) throw new NotFoundError('content version');
        if (draft.version !== null) return;

        const item = await trx
          .selectFrom('content_items')
          .select(['status', 'published_version'])
          .where('id', '=', draft.content_item_id)
          .forUpdate()
          .executeTakeFirstOrThrow();
        if (item.status === 'archived') {
          throw new InvalidInputError('An archived item cannot be published.');
        }
        const next = (item.published_version ?? 0) + 1;
        await trx
          .updateTable('content_versions')
          .set({ version: next, published_at: now, review_state: null, regeneration_note: null })
          .where('id', '=', versionId)
          .execute();
        await trx
          .updateTable('content_items')
          .set({ status: 'published', published_version: next, updated_at: now })
          .where('id', '=', draft.content_item_id)
          .execute();
      });
      const row = await selectVersion(db, versionId);
      if (row === undefined) throw new NotFoundError('content version');
      return toVersion(db, row);
    },

    async getPublished(itemId) {
      const itemRow = await db
        .selectFrom('content_items')
        .selectAll()
        .where('id', '=', itemId)
        .where('status', '=', 'published')
        .executeTakeFirst();
      if (itemRow?.published_version == null) return undefined;
      const versionRow = await db
        .selectFrom('content_versions')
        .selectAll()
        .where('content_item_id', '=', itemId)
        .where('version', '=', itemRow.published_version)
        .executeTakeFirstOrThrow();
      return { item: toItem(itemRow), version: await toVersion(db, versionRow) };
    },
  };
}

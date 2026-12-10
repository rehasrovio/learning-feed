# 0004. One shared content library; each user's copy is an item

- Status: accepted
- Date: 2026-12-10
- Ticket: LF-18

## Context

Decision [0003](0003-own-content-knowledge-platform.md) adds content that Learning Feed writes once and serves to many users. Until now, every table has carried `user_id` (AGENTS.md §1), and everything a user does refers to an `items` row:

- `batch_items` points at `items (id, user_id)`.
- `interactions` points at `items (id, user_id)` and at the batch card.
- Today, the Library and ranking read `items` joined with `sources`.

Two questions follow: where shared content lives, and how a user's batch, actions and Library refer to it.

## Decision

**The library is shared and has no `user_id`.** These tables hold content for everyone:

- `subjects` and `concepts`
- `content_items`: a stable id, card or lesson, concept, difficulty and status
- `content_versions`
- `content_sources`: the reference URL and the extracted text a draft was grounded in
- `content_relationships`: related or prerequisite
- `content_reviews`
- `generation_runs`
- `learning_paths`

This is the one exception to the per-user rule. Its access rule is:

- Readers only ever see published versions, through `/v1/content`. A draft, rejected or archived item answers 404.
- Drafts and editorial actions are only reachable by users with the editor role, under `/v1/studio`.
- Every editorial action is recorded in an audit trail.

**Published versions are immutable.** Editing published content creates a new draft. Approving it publishes the next version number. An item has at most one open draft, and its current published version is a pointer that moves forward.

**A user's copy of library content is an `items` row.** When the batch build first serves a library item to a user, it inserts an `items` row for that user:

- `origin = 'library'`
- `content_item_id` set, and `content_version_id` set to the version served
- no source and no raw payload

Rows from followed sources get `origin = 'source'`, as every row does today. Checks in the database enforce exactly one of the two shapes. `(user_id, content_item_id)` is unique, so a user is never served the same content twice.

Because of this:

- batches, interactions (save, skip, open, done), the offline outbox, the Library and the metrics work on library content without change, and keep their per-user isolation;
- the reader shows the latest published version, and the served version stays on the row as history.

**Migrations expand only.** The new columns are nullable or have defaults that match today's rows (`origin` defaults to `'source'`), so the running code keeps working while they deploy.

## Consequences

- `items` becomes "something in a user's world to read", from a source or from the library. Queries that need the source (ingestion, enrichment, source weights) filter on `origin = 'source'`. Ranking gets a second kind of candidate, with library fields (difficulty, concept, quality) in place of source fields.
- A user's row is created lazily, only for what they are served (at most 30 a day), so storage grows with reading, not with library size × users.
- Per-content performance (save rate, revisit rate by card) joins `items.content_item_id` across users.
- Deleting a user cascades their item rows and actions. The shared library is unaffected.

## Alternatives considered

- **Point `batch_items` and `interactions` at either an item or a content item.** Two nullable references in two tables, and every reader of those tables (Today, Library, metrics, the outbox) branches on which one is set. More change, in more places, for the same result.
- **Copy the whole library into each user's rows.** Simple reads, but storage and writes grow with users × library size, and a correction has to be rewritten into every copy.
- **Give the library a `user_id` (an owner account).** Keeps the rule literally, but the "owner" is meaningless for readers and every reader query would need an exception anyway.

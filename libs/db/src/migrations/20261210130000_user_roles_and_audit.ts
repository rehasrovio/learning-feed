import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-37: user roles and the audit trail of editorial actions.
 *
 * - `users.role` is `reader` or `editor` (default `reader`). Every user that exists when
 *   this runs becomes an editor: until now only the owner's email could sign in, so the
 *   owner is the only row. Users created later are readers until made editors.
 * - `audit_events` records who did what to which record and when (AGENTS.md §13). Rows
 *   are only ever inserted. The actor is kept as `null` when their account is deleted, so
 *   the record survives.
 *
 * Each statement runs separately: PGlite (tests) accepts one statement per query.
 */
const UP_STATEMENTS = [
  `ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'reader'`,
  `ALTER TABLE users ADD CONSTRAINT users_role_known CHECK (role IN ('reader', 'editor'))`,
  `UPDATE users SET role = 'editor'`,

  `CREATE TABLE audit_events (
    id uuid PRIMARY KEY,
    actor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
    action text NOT NULL,
    subject_type text NOT NULL,
    subject_id uuid NOT NULL,
    details jsonb NOT NULL DEFAULT '{}'::jsonb,
    occurred_at timestamptz NOT NULL,
    CONSTRAINT audit_events_action_format CHECK (action ~ '^[a-z]+(\\.[a-z_]+)+$' AND char_length(action) <= 60),
    CONSTRAINT audit_events_subject_type_format CHECK (subject_type ~ '^[a-z_]+$' AND char_length(subject_type) <= 40),
    CONSTRAINT audit_events_details_object CHECK (jsonb_typeof(details) = 'object')
  )`,
  `CREATE INDEX audit_events_subject_idx ON audit_events (subject_type, subject_id, occurred_at)`,
  `CREATE INDEX audit_events_actor_idx ON audit_events (actor_user_id, occurred_at)`,
];

const DOWN_STATEMENTS = [
  'DROP TABLE audit_events',
  'ALTER TABLE users DROP CONSTRAINT users_role_known',
  'ALTER TABLE users DROP COLUMN role',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const userRolesAndAudit: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};

import { newId, type Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';

/**
 * The audit trail (AGENTS.md §13): who did what to which record, and when. Rows are only
 * ever inserted. Editorial actions on the content library are recorded here.
 */

/** Every action the audit trail knows, named `<area>.<what happened>`. */
export const AUDIT_ACTIONS = [
  'content.created',
  'content.edited',
  'content.approved',
  'content.auto_approved',
  'content.rejected',
  'content.regeneration_requested',
  'content.published',
  'content.archived',
  'account.deleted',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Small, non-sensitive context such as a version number or a reason. */
export type AuditDetails = Readonly<Record<string, string | number | boolean | null>>;

export interface AuditEvent {
  /** `null` for actions taken by a job rather than a person. */
  readonly actorUserId: string | null;
  readonly action: AuditAction;
  readonly subjectType: 'content_item' | 'content_version' | 'concept' | 'user';
  readonly subjectId: string;
  readonly details?: AuditDetails;
  readonly occurredAt: Date;
}

export interface AuditStore {
  record(event: AuditEvent): Promise<void>;
  /** A record's events, oldest first. */
  listFor(subjectType: AuditEvent['subjectType'], subjectId: string): Promise<AuditEvent[]>;
}

export function createAuditStore(db: Kysely<Database>): AuditStore {
  return {
    async record(event) {
      await db
        .insertInto('audit_events')
        .values({
          id: newId(),
          actor_user_id: event.actorUserId,
          action: event.action,
          subject_type: event.subjectType,
          subject_id: event.subjectId,
          details: JSON.stringify(event.details ?? {}),
          occurred_at: event.occurredAt,
        })
        .execute();
    },

    async listFor(subjectType, subjectId) {
      const rows = await db
        .selectFrom('audit_events')
        .selectAll()
        .where('subject_type', '=', subjectType)
        .where('subject_id', '=', subjectId)
        .orderBy('occurred_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        actorUserId: row.actor_user_id,
        action: toAction(row.action),
        subjectType,
        subjectId: row.subject_id,
        details: toDetails(row.details),
        occurredAt: row.occurred_at,
      }));
    },
  };
}

function toAction(value: string): AuditAction {
  const known = AUDIT_ACTIONS.find((action) => action === value);
  if (known === undefined) throw new Error(`Unknown audit action in the database: ${value}`);
  return known;
}

function toDetails(value: unknown): AuditDetails {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string | number | boolean | null] =>
        entry[1] === null || ['string', 'number', 'boolean'].includes(typeof entry[1]),
    ),
  );
}

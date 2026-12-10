import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import { newId } from '@learning-feed/db';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAuditStore } from './audit-store.js';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

describe('audit store', () => {
  it('records events and lists a record’s events oldest first', async () => {
    const editor = await insertTestUser(db);
    const audit = createAuditStore(db);
    const itemId = newId();

    await audit.record({
      actorUserId: editor.id,
      action: 'content.published',
      subjectType: 'content_item',
      subjectId: itemId,
      details: { version: 2 },
      occurredAt: new Date('2026-12-10T10:00:00Z'),
    });
    await audit.record({
      actorUserId: editor.id,
      action: 'content.created',
      subjectType: 'content_item',
      subjectId: itemId,
      occurredAt: new Date('2026-12-10T09:00:00Z'),
    });

    const events = await audit.listFor('content_item', itemId);
    expect(events.map((event) => event.action)).toEqual(['content.created', 'content.published']);
    expect(events[1]?.details).toEqual({ version: 2 });
  });

  it('keeps an event when its actor’s account is deleted', async () => {
    const editor = await insertTestUser(db);
    const audit = createAuditStore(db);
    const itemId = newId();
    await audit.record({
      actorUserId: editor.id,
      action: 'content.archived',
      subjectType: 'content_item',
      subjectId: itemId,
      occurredAt: new Date('2026-12-10T10:00:00Z'),
    });

    await db.deleteFrom('users').where('id', '=', editor.id).execute();

    const [event] = await audit.listFor('content_item', itemId);
    expect(event?.actorUserId).toBeNull();
  });

  it('refuses an action name that is not dotted lower case', async () => {
    await expect(
      sql`INSERT INTO audit_events (id, action, subject_type, subject_id, occurred_at)
          VALUES (${newId()}, 'Published', 'content_item', ${newId()}, now())`.execute(db),
    ).rejects.toThrow(/audit_events_action_format/);
  });
});

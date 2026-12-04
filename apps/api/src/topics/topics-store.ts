import { isUniqueViolation, type Database, type TopicRow } from '@learning-feed/db';
import { sql, type Kysely } from 'kysely';
import { ConflictError } from '../common/domain-errors.js';
import type { Topic, TopicsStore } from './topics-service.js';

/** The index that keeps topic names unique per user, ignoring case (LF-3 migration). */
const NAME_UNIQUE_INDEX = 'topics_user_name_unique';

/** Case-folded name, the sort key; matches the expression of `topics_user_name_unique`. */
const foldedName = sql<string>`lower(name)`;

const TOPIC_COLUMNS = ['id', 'name', 'freshness_half_life_hours', 'created_at'] as const;

function toTopic(row: Pick<TopicRow, (typeof TOPIC_COLUMNS)[number]>): Topic {
  return {
    id: row.id,
    name: row.name,
    freshnessHalfLifeHours: row.freshness_half_life_hours,
    createdAt: row.created_at,
  };
}

function nameTaken(): ConflictError {
  return new ConflictError('You already have a topic with this name.', {
    name: ['You already have a topic with this name'],
  });
}

/** `TopicsStore` on Postgres. Every query filters on `user_id`. */
export function createTopicsStore(db: Kysely<Database>): TopicsStore {
  return {
    async listPage(userId, { from, limit }) {
      let query = db
        .selectFrom('topics')
        .select([...TOPIC_COLUMNS, foldedName.as('folded_name')])
        .where('user_id', '=', userId)
        .orderBy(foldedName)
        .limit(limit);
      if (from !== undefined) query = query.where(foldedName, '>', from.after);

      const rows = await query.execute();
      return rows.map((row) => ({ topic: toTopic(row), position: { after: row.folded_name } }));
    },

    async insert(userId, topic) {
      try {
        const row = await db
          .insertInto('topics')
          .values({
            id: topic.id,
            user_id: userId,
            name: topic.name,
            freshness_half_life_hours: topic.freshnessHalfLifeHours,
          })
          .returning(TOPIC_COLUMNS)
          .executeTakeFirstOrThrow();
        return toTopic(row);
      } catch (error) {
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) throw nameTaken();
        throw error;
      }
    },

    async rename(userId, topicId, name) {
      try {
        const row = await db
          .updateTable('topics')
          .set({ name })
          .where('id', '=', topicId)
          .where('user_id', '=', userId)
          .returning(TOPIC_COLUMNS)
          .executeTakeFirst();
        return row === undefined ? undefined : toTopic(row);
      } catch (error) {
        if (isUniqueViolation(error, NAME_UNIQUE_INDEX)) throw nameTaken();
        throw error;
      }
    },
  };
}

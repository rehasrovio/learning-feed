import {
  followedSubjectsSchema,
  SUBJECT_SLUGS,
  type FollowedSubjects,
} from '@learning-feed/shared';
import type { FeedSource } from './feed-source.js';
import { RejectedRequestError } from './request-errors.js';

type SubjectsPart = Pick<FeedSource, 'getSubjects' | 'updateSubjects'>;

/**
 * Followed subjects kept in memory for the fixture build, validated with the same shared
 * schema as `PUT /v1/subjects` and answered in catalogue order, as the API does.
 */
export function createFixtureSubjects(): SubjectsPart {
  let followed: FollowedSubjects = { followed: [] };
  return {
    getSubjects: (signal) => {
      signal.throwIfAborted();
      return Promise.resolve(followed);
    },
    updateSubjects: (request) => {
      const parsed = followedSubjectsSchema.safeParse(request);
      if (!parsed.success) {
        return Promise.reject(
          new RejectedRequestError('Those subjects are not valid.', {
            followed: parsed.error.issues.map((issue) => issue.message),
          }),
        );
      }
      const chosen = new Set(parsed.data.followed);
      followed = { followed: SUBJECT_SLUGS.filter((slug) => chosen.has(slug)) };
      return Promise.resolve(followed);
    },
  };
}

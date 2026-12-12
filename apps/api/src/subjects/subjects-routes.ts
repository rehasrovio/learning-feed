import { followedSubjectsSchema, type FollowedSubjects } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import type { SubjectsStore } from './subjects-store.js';

export interface SubjectsRoutesDependencies {
  readonly subjects: SubjectsStore;
  readonly logger: Logger;
}

/**
 * `/v1/subjects` (LF-45): the subjects the signed-in user follows. One resource per user,
 * so there is no id in the path. PUT replaces the whole list, so sending the same list
 * twice is harmless.
 */
export function subjectsRoutes({ subjects, logger }: SubjectsRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const body: FollowedSubjects = { followed: await subjects.read(context.var.user.id) };
    return context.json(body);
  });

  routes.put('/', async (context) => {
    const { followed } = await parseJsonBody(context, followedSubjectsSchema);
    const body: FollowedSubjects = {
      followed: await subjects.replace(context.var.user.id, followed),
    };
    logger.log('info', 'subjects.updated', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      followed: body.followed.join(','),
    });
    return context.json(body);
  });

  return routes;
}

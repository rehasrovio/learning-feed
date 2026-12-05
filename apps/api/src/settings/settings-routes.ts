import { updateSettingsRequestSchema, type UserSettings } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import type { SettingsService } from './settings-service.js';

export interface SettingsRoutesDependencies {
  readonly settings: SettingsService;
  readonly logger: Logger;
}

/**
 * `/v1/settings`: read and change the signed-in user's batch settings. One resource per
 * user, so there is no id in the path; PATCH changes only the fields it carries.
 */
export function settingsRoutes({ settings, logger }: SettingsRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const body: UserSettings = await settings.read(context.var.user.id);
    return context.json(body);
  });

  routes.patch('/', async (context) => {
    const change = await parseJsonBody(context, updateSettingsRequestSchema);
    const body: UserSettings = await settings.update(context.var.user.id, change);
    logger.log('info', 'settings.updated', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      fields: Object.keys(change).join(','),
    });
    return context.json(body);
  });

  return routes;
}

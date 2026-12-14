import { createPostgresDatabase } from '@learning-feed/db';
import { stdoutLogger } from '../observability/logger.js';
import { createScheduledBatchFunction } from './scheduled-batch-build.js';

/** Entry of the scheduled batch build function bundle (`vite build --mode vercel`). */
export default createScheduledBatchFunction({
  environment: process.env,
  openDatabase: createPostgresDatabase,
  logger: stdoutLogger,
});

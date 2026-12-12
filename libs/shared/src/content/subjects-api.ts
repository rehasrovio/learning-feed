import { z } from 'zod';
import { hasNoDuplicates } from '../common/primitives.js';
import { SUBJECTS, subjectSlugSchema } from './content.js';

/**
 * The subjects a user follows (LF-45). The daily batch draws published library content
 * from them; a user who follows none gets cards from their sources only. The catalogue
 * itself is `SUBJECTS`.
 */
export const followedSubjectsSchema = z.strictObject({
  followed: z
    .array(subjectSlugSchema)
    .max(SUBJECTS.length)
    .refine(hasNoDuplicates, 'A subject is listed once'),
});

/** `GET /v1/subjects` response, and `PUT /v1/subjects` body and response. */
export type FollowedSubjects = z.infer<typeof followedSubjectsSchema>;

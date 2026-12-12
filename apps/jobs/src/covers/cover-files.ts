import { CONTENT_TYPES, SUBJECT_SLUGS, coverSchema } from '@learning-feed/shared';
import { z } from 'zod';

/**
 * The file contract between `cover-export`, an artist outside the app (Claude Code, a
 * person), and `cover-import` (LF-62), like the draft files of LF-49. One request file per
 * published item without a cover; the artist answers with a cover file beside it. Cover
 * files are untrusted input: the import validates them here and the cover with
 * `coverSchema`, which allows only shapes, the palette and the design's slow motions.
 */

export const COVER_REQUEST_FORMAT = 'learning-feed/cover-request@1';
export const COVER_FILE_FORMAT = 'learning-feed/cover@1';

/** Largest cover file read; sixteen shapes are a few kilobytes. */
export const COVER_FILE_MAX_BYTES = 64 * 1024;

export const coverRequestFileName = (itemId: string): string => `${itemId}.cover-request.json`;
export const coverFileName = (itemId: string): string => `${itemId}.cover.json`;
export const COVER_FILE_SUFFIX = '.cover.json';

/**
 * The Quiet Editorial "Cover card" rules (LF-62), given to whoever draws a cover: the
 * artist of `cover-export` and, since LF-64, the writer of a draft.
 */
export const COVER_DESIGN_RULES = [
  'The app draws the cover as SVG in a 280 x 240 box (x right, y down).',
  'Show the idea, not a picture of it: a metaphor in a few shapes (orbits, loops, layers, paths, grids). No text, no faces, no logos.',
  'Use 3 to 10 shapes. Keep the centre of interest near the middle; shapes may run a little past the edges.',
  'Colours come from the palette only. Gold is the one warm accent: at most 3 shapes, usually 1. Prefer evergreen and mint lines on sage or cream, or the ink background for a dark one.',
  'Motion is slow and small: at most 2 or 3 moving shapes, spins of 18 to 48 seconds, breathing of 4 to 12 seconds, drifts of at most 12. Nothing flashes.',
  'Name the art in "motif" with two or three words, such as "Open loops".',
];

/** What the artist of `cover-export` is asked to do. */
export const COVER_INSTRUCTIONS = [
  'Draw a calm, abstract cover for this learning card, shown above its title before reading.',
  'Reply with the cover JSON only, matching coverSchema.',
  ...COVER_DESIGN_RULES,
].join('\n');

const itemIdSchema = z.uuid();

export const coverRequestFileSchema = z.object({
  format: z.literal(COVER_REQUEST_FORMAT),
  itemId: itemIdSchema,
  type: z.enum(CONTENT_TYPES),
  subject: z.enum(SUBJECT_SLUGS),
  concept: z.string(),
  title: z.string(),
  learningObjective: z.string(),
  /** Where the artist puts the cover, beside this file. */
  coverFile: z.string(),
  instructions: z.string(),
  coverSchema: z.record(z.string(), z.unknown()),
});
export type CoverRequestFile = z.infer<typeof coverRequestFileSchema>;

export const coverFileSchema = z.object({
  format: z.literal(COVER_FILE_FORMAT),
  itemId: itemIdSchema,
  /** Who drew it, such as `claude-code/claude-opus-5-5`; stored with the cover. */
  writer: z.string().trim().min(1).max(100),
  cover: coverSchema,
});
export type CoverFile = z.infer<typeof coverFileSchema>;

/** JSON Schema of a cover, for the artist. */
export function coverJsonSchema(): Record<string, unknown> {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(coverSchema, { io: 'input' }) };
  delete schema['$schema'];
  return schema;
}

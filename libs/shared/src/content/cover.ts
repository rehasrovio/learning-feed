import { z } from 'zod';

/**
 * A card's cover (LF-62): the slow, abstract art shown above its title before reading,
 * after the "Cover card" artboard of the Quiet Editorial design. A cover is data, never
 * markup: a few shapes, each with one of the design's motions, drawn by the app as SVG
 * in a 280 × 240 box. Because it is data it can be validated, cannot inject anything, and
 * keeps to the design's rules by construction:
 *
 * - colours come from the palette below only (ink, evergreen and one warm accent, gold);
 * - nothing moves more than 12 px (`drift.distance`), and nothing flashes;
 * - spins are slow (18–48 s a turn), breathing is gentle (4–12 s, at most 8 % larger);
 * - at most `COVER_SHAPES_MAX` shapes, and gold on at most `COVER_ACCENT_SHAPES_MAX`.
 */

/** The cover's drawing box, in SVG user units. Shapes may run past it a little. */
export const COVER_WIDTH = 280;
export const COVER_HEIGHT = 240;
const OVERDRAW = 40;

export const COVER_SHAPES_MAX = 16;
/** "One warm accent per cover": gold paints at most this many shapes. */
export const COVER_ACCENT_SHAPES_MAX = 3;

/** The design's palette, by name (Quiet Editorial tokens). */
export const COVER_COLORS = {
  ink: '#20241F',
  evergreen: '#285C4D',
  mint: '#A7D4B7',
  gold: '#D8A45D',
  sage: '#E5EEE7',
  cream: '#EFE4CF',
  paper: '#FFFEFA',
} as const;
export type CoverColor = keyof typeof COVER_COLORS;
const colorSchema = z.enum(Object.keys(COVER_COLORS) as [CoverColor, ...CoverColor[]]);

/** What a cover is drawn on. `ink` is the dark ground of the "heat haze" example. */
export const COVER_BACKGROUNDS = ['sage', 'cream', 'paper', 'ink'] as const;

const x = z
  .number()
  .min(-OVERDRAW)
  .max(COVER_WIDTH + OVERDRAW);
const y = z
  .number()
  .min(-OVERDRAW)
  .max(COVER_HEIGHT + OVERDRAW);

/** One of the design's motions. Durations in seconds; distance in SVG units (≈ px). */
export const coverMotionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  /** A slow turn about the shape's own centre. */
  z.object({
    type: z.literal('spin'),
    seconds: z.number().min(18).max(48),
    reverse: z.boolean().default(false),
  }),
  /** Grows by up to 8 % and back. */
  z.object({
    type: z.literal('breathe'),
    seconds: z.number().min(4).max(12),
    delaySeconds: z.number().min(0).max(4).default(0),
  }),
  /** Sways sideways by `distance` each way. */
  z.object({
    type: z.literal('drift'),
    seconds: z.number().min(6).max(24),
    distance: z.number().min(2).max(12),
    reverse: z.boolean().default(false),
  }),
]);
export type CoverMotion = z.infer<typeof coverMotionSchema>;

const paint = {
  fill: colorSchema.nullable().default(null),
  stroke: colorSchema.nullable().default(null),
  strokeWidth: z.number().min(0.5).max(6).default(1.5),
  opacity: z.number().min(0.1).max(1).default(1),
  /** Dash and gap lengths, for broken rings and dashed lines. */
  dash: z
    .tuple([z.number().min(1).max(600), z.number().min(1).max(600)])
    .nullable()
    .default(null),
  motion: coverMotionSchema.default({ type: 'none' }),
};

export const coverShapeSchema = z
  .discriminatedUnion('shape', [
    z.object({ shape: z.literal('circle'), cx: x, cy: y, r: z.number().min(1).max(160), ...paint }),
    z.object({ shape: z.literal('line'), x1: x, y1: y, x2: x, y2: y, ...paint }),
    z.object({
      shape: z.literal('rect'),
      x,
      y,
      width: z
        .number()
        .min(1)
        .max(COVER_WIDTH + 2 * OVERDRAW),
      height: z
        .number()
        .min(1)
        .max(COVER_HEIGHT + 2 * OVERDRAW),
      rx: z.number().min(0).max(24).default(0),
      ...paint,
    }),
  ])
  .refine((shape) => shape.fill !== null || shape.stroke !== null, {
    error: 'A shape needs a fill or a stroke',
  })
  .refine((shape) => shape.shape !== 'line' || shape.stroke !== null, {
    error: 'A line needs a stroke',
  });
export type CoverShape = z.infer<typeof coverShapeSchema>;

export const coverSchema = z
  .object({
    /** A two- or three-word name for the art, such as "Open loops"; shown as a chip. */
    motif: z.string().trim().min(1).max(24),
    background: z.enum(COVER_BACKGROUNDS),
    shapes: z.array(coverShapeSchema).min(1).max(COVER_SHAPES_MAX),
  })
  .refine(
    (cover) =>
      cover.shapes.filter((shape) => shape.fill === 'gold' || shape.stroke === 'gold').length <=
      COVER_ACCENT_SHAPES_MAX,
    {
      error: `Gold, the warm accent, paints at most ${String(COVER_ACCENT_SHAPES_MAX)} shapes`,
      path: ['shapes'],
    },
  );
export type Cover = z.infer<typeof coverSchema>;
export type CoverInput = z.input<typeof coverSchema>;

import { coverSchema, type Cover, type SubjectSlug } from '@learning-feed/shared';

/**
 * Each subject's cover (LF-62), drawn for content that has no cover of its own yet. They
 * follow the "Cover card" artboard of the Quiet Editorial design: one idea in a few lines,
 * evergreen and mint on a pale ground, one gold accent, slow motion. Parsed at load, so a
 * shape outside the cover contract fails the tests rather than a reader's screen.
 */
export const SUBJECT_COVERS: Readonly<Record<SubjectSlug, Cover>> = {
  // A network: nodes joined by lines, one of them lit.
  technology: coverSchema.parse({
    motif: 'Quiet network',
    background: 'sage',
    shapes: [
      { shape: 'line', x1: 70, y1: 80, x2: 150, y2: 130, stroke: 'evergreen', opacity: 0.5 },
      { shape: 'line', x1: 150, y1: 130, x2: 220, y2: 70, stroke: 'evergreen', opacity: 0.5 },
      { shape: 'line', x1: 150, y1: 130, x2: 190, y2: 190, stroke: 'evergreen', opacity: 0.5 },
      { shape: 'line', x1: 70, y1: 80, x2: 90, y2: 180, stroke: 'evergreen', opacity: 0.5 },
      { shape: 'circle', cx: 70, cy: 80, r: 7, fill: 'evergreen' },
      { shape: 'circle', cx: 220, cy: 70, r: 7, fill: 'evergreen' },
      { shape: 'circle', cx: 190, cy: 190, r: 7, fill: 'evergreen' },
      { shape: 'circle', cx: 90, cy: 180, r: 7, fill: 'evergreen' },
      {
        shape: 'circle',
        cx: 150,
        cy: 130,
        r: 11,
        fill: 'gold',
        motion: { type: 'breathe', seconds: 6 },
      },
      {
        shape: 'rect',
        x: 30,
        y: 30,
        width: 220,
        height: 180,
        rx: 18,
        stroke: 'mint',
        dash: [4, 10],
        motion: { type: 'drift', seconds: 18, distance: 6 },
      },
    ],
  }),
  // Open loops: thoughts circling, one not yet closed.
  psychology: coverSchema.parse({
    motif: 'Open loops',
    background: 'cream',
    shapes: [
      {
        shape: 'circle',
        cx: 140,
        cy: 120,
        r: 88,
        stroke: 'evergreen',
        strokeWidth: 1.5,
        dash: [430, 123],
        motion: { type: 'spin', seconds: 48 },
      },
      {
        shape: 'circle',
        cx: 140,
        cy: 120,
        r: 58,
        stroke: 'evergreen',
        opacity: 0.6,
        dash: [250, 115],
        motion: { type: 'spin', seconds: 36, reverse: true },
      },
      {
        shape: 'circle',
        cx: 140,
        cy: 120,
        r: 28,
        stroke: 'mint',
        strokeWidth: 3,
        motion: { type: 'breathe', seconds: 8 },
      },
      { shape: 'circle', cx: 228, cy: 120, r: 6, fill: 'gold' },
    ],
  }),
  // An orbit around a warm centre.
  science: coverSchema.parse({
    motif: 'Slow orbit',
    background: 'sage',
    shapes: [
      {
        shape: 'circle',
        cx: 140,
        cy: 120,
        r: 90,
        stroke: 'evergreen',
        opacity: 0.5,
        dash: [5, 9],
        motion: { type: 'spin', seconds: 40 },
      },
      { shape: 'circle', cx: 140, cy: 120, r: 54, stroke: 'mint', strokeWidth: 2 },
      {
        shape: 'circle',
        cx: 140,
        cy: 120,
        r: 18,
        fill: 'gold',
        motion: { type: 'breathe', seconds: 7 },
      },
      { shape: 'circle', cx: 230, cy: 120, r: 8, fill: 'evergreen' },
      { shape: 'circle', cx: 140, cy: 66, r: 5, fill: 'evergreen', opacity: 0.7 },
    ],
  }),
  // Rising steps: growth over time.
  'business-economics': coverSchema.parse({
    motif: 'Rising steps',
    background: 'cream',
    shapes: [
      { shape: 'rect', x: 50, y: 160, width: 36, height: 40, rx: 4, fill: 'mint' },
      { shape: 'rect', x: 98, y: 132, width: 36, height: 68, rx: 4, fill: 'mint' },
      {
        shape: 'rect',
        x: 146,
        y: 100,
        width: 36,
        height: 100,
        rx: 4,
        fill: 'evergreen',
        opacity: 0.8,
      },
      { shape: 'rect', x: 194, y: 62, width: 36, height: 138, rx: 4, fill: 'evergreen' },
      { shape: 'line', x1: 30, y1: 200, x2: 250, y2: 200, stroke: 'ink', opacity: 0.5 },
      {
        shape: 'circle',
        cx: 212,
        cy: 40,
        r: 9,
        fill: 'gold',
        motion: { type: 'breathe', seconds: 6 },
      },
      {
        shape: 'line',
        x1: 40,
        y1: 150,
        x2: 240,
        y2: 50,
        stroke: 'evergreen',
        opacity: 0.4,
        dash: [3, 7],
        motion: { type: 'drift', seconds: 16, distance: 8 },
      },
    ],
  }),
};

/** The cover to draw: the content's own, or its subject's. */
export function coverFor(cover: Cover | null, subject: SubjectSlug): Cover {
  return cover ?? SUBJECT_COVERS[subject];
}

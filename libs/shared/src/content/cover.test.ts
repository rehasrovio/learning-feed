import { describe, expect, it } from 'vitest';
import { coverSchema, type CoverInput } from './cover.js';

const openLoops: CoverInput = {
  motif: 'Open loops',
  background: 'sage',
  shapes: [
    {
      shape: 'circle',
      cx: 140,
      cy: 120,
      r: 92,
      stroke: 'evergreen',
      dash: [470, 108],
      motion: { type: 'spin', seconds: 48 },
    },
    {
      shape: 'circle',
      cx: 140,
      cy: 120,
      r: 6,
      fill: 'evergreen',
      motion: { type: 'breathe', seconds: 5 },
    },
    { shape: 'circle', cx: 232, cy: 120, r: 5, fill: 'gold' },
    {
      shape: 'line',
      x1: -30,
      y1: 200,
      x2: 310,
      y2: 200,
      stroke: 'mint',
      motion: { type: 'drift', seconds: 12, distance: 8 },
    },
  ],
};

const withShape = (shape: unknown) => ({ ...openLoops, shapes: [shape] });

describe('a cover', () => {
  it("accepts the design's kind of art, filling in the defaults", () => {
    const cover = coverSchema.parse(openLoops);

    expect(cover.shapes[2]).toMatchObject({
      stroke: null,
      strokeWidth: 1.5,
      opacity: 1,
      dash: null,
      motion: { type: 'none' },
    });
    expect(cover.shapes[0]?.motion).toEqual({ type: 'spin', seconds: 48, reverse: false });
  });

  it.each([
    [
      'a fast spin',
      { shape: 'circle', cx: 1, cy: 1, r: 5, fill: 'ink', motion: { type: 'spin', seconds: 3 } },
    ],
    [
      'a drift of more than 12',
      {
        shape: 'circle',
        cx: 1,
        cy: 1,
        r: 5,
        fill: 'ink',
        motion: { type: 'drift', seconds: 8, distance: 30 },
      },
    ],
    ['a colour outside the palette', { shape: 'circle', cx: 1, cy: 1, r: 5, fill: '#ff0000' }],
    ['a shape with no paint', { shape: 'rect', x: 1, y: 1, width: 5, height: 5 }],
    ['a line with no stroke', { shape: 'line', x1: 1, y1: 1, x2: 5, y2: 5, fill: 'ink' }],
    ['a shape far outside the box', { shape: 'circle', cx: 900, cy: 1, r: 5, fill: 'ink' }],
    ['markup in place of a shape', { shape: 'path', d: 'M0 0' }],
  ])('refuses %s', (_name, shape) => {
    expect(coverSchema.safeParse(withShape(shape)).success).toBe(false);
  });

  it('keeps gold, the warm accent, to three shapes', () => {
    const dot = { shape: 'circle', cx: 10, cy: 10, r: 4, fill: 'gold' } as const;

    expect(coverSchema.safeParse({ ...openLoops, shapes: [dot, dot, dot] }).success).toBe(true);
    expect(coverSchema.safeParse({ ...openLoops, shapes: [dot, dot, dot, dot] }).success).toBe(
      false,
    );
  });

  it('refuses an empty cover, too many shapes and a long motif', () => {
    const dot = { shape: 'circle', cx: 10, cy: 10, r: 4, fill: 'ink' } as const;

    expect(coverSchema.safeParse({ ...openLoops, shapes: [] }).success).toBe(false);
    expect(coverSchema.safeParse({ ...openLoops, shapes: Array(17).fill(dot) }).success).toBe(
      false,
    );
    expect(coverSchema.safeParse({ ...openLoops, motif: 'x'.repeat(25) }).success).toBe(false);
  });
});

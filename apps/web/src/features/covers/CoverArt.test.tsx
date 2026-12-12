import { COVER_COLORS, SUBJECT_SLUGS, coverSchema } from '@learning-feed/shared';
import { seasonsCoverFixture } from '@learning-feed/shared/fixtures';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CoverArt } from './CoverArt.js';
import { SUBJECT_COVERS, coverFor } from './subject-covers.js';

describe('CoverArt', () => {
  it('draws every shape of the cover, hidden from screen readers, with its motif', () => {
    const { container, getByText } = render(<CoverArt cover={seasonsCoverFixture} />);

    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    // The background, then one element per shape.
    expect(svg?.children).toHaveLength(seasonsCoverFixture.shapes.length + 1);
    expect(getByText('Tilted orbit').className).toBe('cover-art__motif');
  });

  it('paints from the palette and turns motions into slow animations', () => {
    const { container } = render(<CoverArt cover={seasonsCoverFixture} />);

    const orbit = container.querySelector<SVGElement>('.cover-art__spin');
    expect(orbit?.getAttribute('stroke')).toBe(COVER_COLORS.evergreen);
    expect(orbit?.style.animationDuration).toBe('48s');
    const sun = container.querySelector('.cover-art__breathe');
    expect(sun?.getAttribute('fill')).toBe(COVER_COLORS.gold);
    const horizon = container.querySelector<SVGElement>('.cover-art__drift');
    expect(horizon?.style.getPropertyValue('--cover-drift')).toBe('8px');
  });
});

describe('subject covers', () => {
  it.each(SUBJECT_SLUGS)('%s has a cover within the contract', (subject) => {
    expect(coverSchema.safeParse(SUBJECT_COVERS[subject]).success).toBe(true);
  });

  it('are used only when the content has no cover of its own', () => {
    expect(coverFor(seasonsCoverFixture, 'technology')).toBe(seasonsCoverFixture);
    expect(coverFor(null, 'technology')).toBe(SUBJECT_COVERS.technology);
  });
});

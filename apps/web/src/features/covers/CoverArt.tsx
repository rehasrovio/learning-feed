import {
  COVER_COLORS,
  COVER_HEIGHT,
  COVER_WIDTH,
  type Cover,
  type CoverMotion,
  type CoverShape,
} from '@learning-feed/shared';
import type { CSSProperties } from 'react';
import './covers.css';

interface CoverArtProps {
  readonly cover: Cover;
}

/**
 * A card's cover (LF-62), drawn from its data as SVG. Decorative: hidden from screen
 * readers, since the title below says what the card is about. Motions are CSS animations
 * (`covers.css`); with reduced motion they are off and the art rests at its first frame.
 */
export function CoverArt({ cover }: CoverArtProps) {
  return (
    <div
      className="cover-art"
      data-motif={cover.motif}
      // The frame is wider than the drawing; its own ground fills the sides.
      style={{ ['--cover-ground' as string]: COVER_COLORS[cover.background] }}
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${String(COVER_WIDTH)} ${String(COVER_HEIGHT)}`}
        // `meet`, never `slice`: the whole drawing always shows. Slicing a 280 × 240 drawing
        // into a wide, short frame cut most of it away (half the steps, the sun's top).
        preserveAspectRatio="xMidYMid meet"
      >
        <rect width={COVER_WIDTH} height={COVER_HEIGHT} fill={COVER_COLORS[cover.background]} />
        {cover.shapes.map((shape, index) => (
          // Shapes have no identity beyond their place in the drawing, which never changes.
          <ShapeView key={index} shape={shape} />
        ))}
      </svg>
      <span className="cover-art__motif">{cover.motif}</span>
    </div>
  );
}

function ShapeView({ shape }: { readonly shape: CoverShape }) {
  const props = { ...paintProps(shape), ...motionProps(shape.motion) };
  switch (shape.shape) {
    case 'circle':
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...props} />;
    case 'line':
      return <line x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} {...props} />;
    case 'rect':
      return (
        <rect
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          {...props}
        />
      );
  }
}

interface Paint {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly strokeLinecap: 'round';
  readonly opacity: number;
  readonly strokeDasharray?: string;
}

function paintProps(shape: CoverShape): Paint {
  return {
    fill: shape.fill === null ? 'none' : COVER_COLORS[shape.fill],
    stroke: shape.stroke === null ? 'none' : COVER_COLORS[shape.stroke],
    strokeWidth: shape.strokeWidth,
    strokeLinecap: 'round',
    opacity: shape.opacity,
    ...(shape.dash === null ? {} : { strokeDasharray: shape.dash.join(' ') }),
  };
}

/** A motion becomes a class and the custom properties `covers.css` reads. */
function motionProps(motion: CoverMotion): { className?: string; style?: CSSProperties } {
  switch (motion.type) {
    case 'none':
      return {};
    case 'spin':
      return {
        className: 'cover-art__spin',
        style: {
          animationDuration: `${String(motion.seconds)}s`,
          animationDirection: motion.reverse ? 'reverse' : 'normal',
        },
      };
    case 'breathe':
      return {
        className: 'cover-art__breathe',
        style: {
          animationDuration: `${String(motion.seconds)}s`,
          animationDelay: `${String(motion.delaySeconds)}s`,
        },
      };
    case 'drift':
      return {
        className: 'cover-art__drift',
        style: {
          animationDuration: `${String(motion.seconds)}s`,
          animationDirection: motion.reverse ? 'reverse' : 'normal',
          ['--cover-drift' as string]: `${String(motion.distance)}px`,
        },
      };
  }
}

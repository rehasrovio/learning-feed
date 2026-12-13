import type { QuickCheck } from '@learning-feed/shared';
import { useId, useState, type ReactNode } from 'react';
import './reader-blocks.css';

/**
 * The reader's semantic blocks from the Quiet Editorial design (LF-60): Key idea, Try it,
 * Remember this and Quick check. Content published before them has none and reads as before.
 */

/** Paragraphs of a text field, split on blank lines. */
export function Paragraphs({ text }: { readonly text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((paragraph) => (
        <p key={paragraph}>{paragraph}</p>
      ))}
    </>
  );
}

/** A labelled block; the label names it for screen readers too. */
function Block({
  className,
  label,
  children,
}: {
  readonly className: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const labelId = useId();
  return (
    <section className={className} aria-labelledby={labelId}>
      <h2 className="reader__block-label" id={labelId}>
        {label}
      </h2>
      {children}
    </section>
  );
}

export function KeyIdea({ text }: { readonly text: string }) {
  return (
    <Block className="reader__key-idea" label="Key idea">
      <p>{text}</p>
    </Block>
  );
}

export function TryIt({ text }: { readonly text: string }) {
  return (
    <Block className="reader__try-it" label="Try it">
      <p>{text}</p>
    </Block>
  );
}

/** The takeaway panel, with the quick check when there is one. */
export function RememberThis({
  text,
  children,
}: {
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <Block className="reader__remember" label="Remember this">
      <p className="reader__remember-text">{text}</p>
      {children}
    </Block>
  );
}

interface QuickCheckViewProps {
  readonly check: QuickCheck;
  /** The line above the question. */
  readonly title?: string;
  /** Called on the first pick, so an answer can be recorded once (LF-73). */
  readonly onAnswer?: () => void;
  /** Shown once an option is picked, such as the card's Key idea on a revisit. */
  readonly afterAnswer?: ReactNode;
}

/**
 * One multiple-choice question. Never scored: picking an option says whether it was right
 * and, if not, which one was. In the reader it is optional and not recorded; on a revisit
 * the first pick is recorded as answered (`onAnswer`).
 */
export function QuickCheckView({
  check,
  title = 'Quick check (optional)',
  onAnswer,
  afterAnswer,
}: QuickCheckViewProps) {
  const [picked, setPicked] = useState<number | null>(null);
  const questionId = useId();
  const answer = check.options[check.answerIndex];
  return (
    <div className="reader__quick-check" role="group" aria-labelledby={questionId}>
      <p className="reader__quick-check-title">{title}</p>
      <p className="reader__quick-check-question" id={questionId}>
        {check.question}
      </p>
      <div className="reader__quick-check-options">
        {check.options.map((option, index) => (
          <button
            key={option}
            type="button"
            className="reader__option"
            aria-pressed={picked === index}
            data-result={picked === null ? undefined : optionResult(index, picked, check)}
            onClick={() => {
              if (picked === null) onAnswer?.();
              setPicked(index);
            }}
          >
            {option}
          </button>
        ))}
      </div>
      <p className="reader__quick-check-feedback" aria-live="polite">
        {picked === null
          ? ''
          : picked === check.answerIndex
            ? 'Right.'
            : `Not quite. The answer is: ${answer ?? ''}`}
      </p>
      {picked === null ? null : afterAnswer}
    </div>
  );
}

function optionResult(index: number, picked: number, check: QuickCheck): string | undefined {
  if (index === check.answerIndex) return 'right';
  if (index === picked) return 'wrong';
  return undefined;
}

import type { QuickCheck } from '@learning-feed/shared';
import { useId, useState, type ReactNode } from 'react';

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

/**
 * One multiple-choice question. Optional and never scored or recorded: picking an option
 * says whether it was right and, if not, which one was.
 */
export function QuickCheckView({ check }: { readonly check: QuickCheck }) {
  const [picked, setPicked] = useState<number | null>(null);
  const questionId = useId();
  const answer = check.options[check.answerIndex];
  return (
    <div className="reader__quick-check" role="group" aria-labelledby={questionId}>
      <p className="reader__quick-check-title">Quick check (optional)</p>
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
    </div>
  );
}

function optionResult(index: number, picked: number, check: QuickCheck): string | undefined {
  if (index === check.answerIndex) return 'right';
  if (index === picked) return 'wrong';
  return undefined;
}

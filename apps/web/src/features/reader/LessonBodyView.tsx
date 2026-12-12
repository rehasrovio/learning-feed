import type { LessonBody } from '@learning-feed/shared';
import { useEffect, useRef, useState } from 'react';

interface LessonBodyViewProps {
  readonly body: LessonBody;
  /** Called by "Finish lesson", after the questions. */
  readonly onFinish: () => void;
}

/**
 * A lesson one section at a time, with its progress, then the check-your-understanding
 * questions. Answers are revealed on request and nothing is scored.
 */
export function LessonBodyView({ body, onFinish }: LessonBodyViewProps) {
  const { sections, questions } = body;
  // Steps are the sections, then one step for the questions.
  const steps = sections.length + 1;
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const section = sections[step];

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  return (
    <div className="reader__body">
      <p className="reader__objective">{body.learningObjective}</p>
      <div className="reader__progress">
        <progress max={steps} value={step + 1} aria-label="Lesson progress" />
        <span>
          {section === undefined
            ? 'Check your understanding'
            : `Section ${String(step + 1)} of ${String(sections.length)}`}
        </span>
      </div>

      {section === undefined ? (
        <section>
          <h2 className="reader__subheading" tabIndex={-1} ref={heading}>
            Check your understanding
          </h2>
          <ol className="reader__questions">
            {questions.map((question) => (
              <QuestionView key={question.question} {...question} />
            ))}
          </ol>
        </section>
      ) : (
        <section>
          <h2 className="reader__subheading" tabIndex={-1} ref={heading}>
            {section.heading}
          </h2>
          {section.body.split(/\n{2,}/).map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      )}

      <div className="reader__steps">
        <button
          type="button"
          className="button"
          disabled={step === 0}
          onClick={() => {
            setStep(step - 1);
          }}
        >
          Previous
        </button>
        {step < steps - 1 ? (
          <button
            type="button"
            className="button button--primary"
            onClick={() => {
              setStep(step + 1);
            }}
          >
            Next
          </button>
        ) : (
          <button type="button" className="button button--primary" onClick={onFinish}>
            Finish lesson
          </button>
        )}
      </div>
    </div>
  );
}

function QuestionView({
  question,
  answer,
}: {
  readonly question: string;
  readonly answer: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <li className="reader__question">
      <p>{question}</p>
      {shown ? (
        <p className="reader__answer">{answer}</p>
      ) : (
        <button
          type="button"
          className="button"
          onClick={() => {
            setShown(true);
          }}
        >
          Show answer
        </button>
      )}
    </li>
  );
}

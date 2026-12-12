import {
  BATCH_SIZE_DEFAULT,
  BATCH_SIZES,
  SUBJECTS,
  type BatchSize,
  type SubjectSlug,
} from '@learning-feed/shared';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useServices } from '../../app/services.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { deviceTimeZoneSetting, toUtcTimestamp } from '../../platform/clock.js';
import { saveOnboarding, type OnboardingChoices } from './onboarding-store.js';
import { useApplyOnboardingMutation } from './use-apply-onboarding.js';
import './onboarding.css';

interface OnboardingScreenProps {
  onComplete: (choices: OnboardingChoices) => void;
}

const STEP_COUNT = 2;
type Step = 1 | 2;

/** First run only: the subjects to follow, then batch size and add to home screen. */
export function OnboardingScreen({ onComplete }: OnboardingScreenProps) {
  const { store, clock } = useServices();
  const [step, setStep] = useState<Step>(1);
  const [subjects, setSubjects] = useState<readonly SubjectSlug[]>([]);
  const applyChoices = useApplyOnboardingMutation();
  const [batchSize, setBatchSize] = useState<BatchSize>(BATCH_SIZE_DEFAULT);
  const heading = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);

  // Each new step moves focus to its heading, so screen readers start at the question.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  function finish() {
    applyChoices.mutate(
      { subjects, settings: { batchSize, ...deviceTimeZoneSetting() } },
      {
        onSuccess: () => {
          const choices: OnboardingChoices = {
            batchSize,
            completedAt: toUtcTimestamp(clock.now()),
          };
          saveOnboarding(store, choices);
          onComplete(choices);
        },
      },
    );
  }

  return (
    <main className="onboarding">
      <div className="onboarding__progress">
        <div className="onboarding__bars" aria-hidden="true">
          {Array.from({ length: STEP_COUNT }, (_, index) => (
            <span
              key={index}
              className={index < step ? 'onboarding__bar onboarding__bar--done' : 'onboarding__bar'}
            />
          ))}
        </div>
        <p className="onboarding__step">
          Step {step} of {STEP_COUNT}
        </p>
      </div>
      {step === 1 ? (
        <SubjectsStep
          heading={heading}
          selected={subjects}
          onChange={setSubjects}
          onContinue={() => {
            setStep(2);
          }}
        />
      ) : (
        <BatchSizeStep
          heading={heading}
          batchSize={batchSize}
          onChange={setBatchSize}
          saving={applyChoices.isPending}
          error={applyChoices.error === null ? null : finishErrorOf(applyChoices.error)}
          onBack={() => {
            applyChoices.reset();
            setStep(1);
          }}
          onFinish={finish}
        />
      )}
    </main>
  );
}

type HeadingRef = RefObject<HTMLHeadingElement | null>;

/** What to say when storing the picks failed; the button then tries again. */
function finishErrorOf(error: Error): string {
  if (error instanceof RejectedRequestError) return error.message;
  return 'Could not save your choices. Check your connection and try again.';
}

function SubjectsStep({
  heading,
  selected,
  onChange,
  onContinue,
}: {
  heading: HeadingRef;
  selected: readonly SubjectSlug[];
  onChange: (subjects: readonly SubjectSlug[]) => void;
  onContinue: () => void;
}) {
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          What do you want to get good at?
        </h1>
        <p className="onboarding__lead">
          Pick one or more subjects. Your daily batch is made of short cards and lessons on them,
          easiest first.
        </p>
      </div>
      <div className="tile-grid" role="group" aria-label="Subjects">
        {SUBJECTS.map((subject) => {
          const isOn = selected.includes(subject.slug);
          return (
            <button
              key={subject.slug}
              type="button"
              className="tile"
              aria-pressed={isOn}
              onClick={() => {
                onChange(
                  isOn
                    ? selected.filter((slug) => slug !== subject.slug)
                    : [...selected, subject.slug],
                );
              }}
            >
              {subject.name}
            </button>
          );
        })}
      </div>
      <div className="onboarding__footer">
        <p className="onboarding__count" role="status">
          {selected.length === 0 ? 'Pick at least one.' : `${String(selected.length)} picked`}
        </p>
        <button
          type="button"
          className="button button--primary"
          disabled={selected.length === 0}
          onClick={onContinue}
        >
          Continue
        </button>
      </div>
    </>
  );
}

function BatchSizeStep({
  heading,
  batchSize,
  saving,
  error,
  onChange,
  onBack,
  onFinish,
}: {
  heading: HeadingRef;
  batchSize: BatchSize;
  /** The picks are being stored on the server. */
  saving: boolean;
  /** Why storing the picks failed, if it did. */
  error: string | null;
  onChange: (size: BatchSize) => void;
  onBack: () => void;
  onFinish: () => void;
}) {
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          How many cards a day?
        </h1>
        <p className="onboarding__lead">
          Each day&apos;s batch has a real end. Start small; you can change this later.
        </p>
      </div>
      <fieldset className="tile-grid onboarding__sizes">
        <legend className="visually-hidden">Cards per day</legend>
        {BATCH_SIZES.map((size) => (
          <label key={size} className="tile onboarding__size">
            <input
              type="radio"
              name="batch-size"
              value={size}
              checked={batchSize === size}
              onChange={() => {
                onChange(size);
              }}
            />
            <span>{size} cards</span>
          </label>
        ))}
      </fieldset>
      <AddToHomeScreen />
      <div className="onboarding__footer">
        {error === null ? null : (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        <div className="onboarding__buttons">
          <button type="button" className="button" onClick={onBack} disabled={saving}>
            Back
          </button>
          <button
            type="button"
            className="button button--primary"
            onClick={onFinish}
            disabled={saving}
          >
            {saving ? 'Saving your choices…' : 'Start reading'}
          </button>
        </div>
      </div>
    </>
  );
}

function AddToHomeScreen() {
  const { installPrompt } = useServices();
  const state = useSyncExternalStore(installPrompt.subscribe, installPrompt.state);
  return (
    <section className="onboarding__install" aria-labelledby="install-title">
      <h2 className="onboarding__install-title" id="install-title">
        Put it where LinkedIn was
      </h2>
      {state === 'installed' ? (
        <p>It is already on your home screen.</p>
      ) : state === 'available' ? (
        <>
          <p>Add Learning Feed to your home screen so it opens like an app, even offline.</p>
          <button
            type="button"
            className="button"
            onClick={() => {
              installPrompt.install().catch((error: unknown) => {
                console.warn('The browser did not show its install dialog.', error);
              });
            }}
          >
            Add to home screen
          </button>
        </>
      ) : (
        <p>
          Add Learning Feed to your home screen so it opens like an app, even offline: open your
          browser&apos;s menu and choose <strong>Add to Home Screen</strong> (on iPhone, tap Share
          first).
        </p>
      )}
    </section>
  );
}

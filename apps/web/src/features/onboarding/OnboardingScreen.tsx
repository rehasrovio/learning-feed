import {
  PACE_MINUTES_DEFAULT,
  SUBJECTS,
  type PaceMinutes,
  type SubjectSlug,
} from '@learning-feed/shared';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useServices } from '../../app/services.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { deviceTimeZoneSetting, toUtcTimestamp } from '../../platform/clock.js';
import { PacePicker } from '../../ui/PacePicker.js';
import { saveOnboarding, type OnboardingChoices } from './onboarding-store.js';
import { useApplyOnboardingMutation } from './use-apply-onboarding.js';
import './onboarding.css';

interface OnboardingScreenProps {
  onComplete: (choices: OnboardingChoices) => void;
}

const STEP_COUNT = 2;
type Step = 1 | 2;

/** First run only: the subjects to follow and the daily pace, then add to home screen. */
export function OnboardingScreen({ onComplete }: OnboardingScreenProps) {
  const { store, clock } = useServices();
  const [step, setStep] = useState<Step>(1);
  const [subjects, setSubjects] = useState<readonly SubjectSlug[]>([]);
  const applyChoices = useApplyOnboardingMutation();
  const [paceMinutes, setPaceMinutes] = useState<PaceMinutes>(PACE_MINUTES_DEFAULT);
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
      { subjects, settings: { paceMinutes, ...deviceTimeZoneSetting() } },
      {
        onSuccess: () => {
          const choices: OnboardingChoices = {
            paceMinutes,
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
          paceMinutes={paceMinutes}
          onPaceChange={setPaceMinutes}
          onContinue={() => {
            setStep(2);
          }}
        />
      ) : (
        <InstallStep
          heading={heading}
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
  paceMinutes,
  onPaceChange,
  onContinue,
}: {
  heading: HeadingRef;
  selected: readonly SubjectSlug[];
  onChange: (subjects: readonly SubjectSlug[]) => void;
  paceMinutes: PaceMinutes;
  onPaceChange: (pace: PaceMinutes) => void;
  onContinue: () => void;
}) {
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          What do you want to understand better?
        </h1>
        <p className="onboarding__lead">
          Pick one or more. Your daily set is made of short cards and lessons on them, easiest
          first.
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
      <PacePicker
        name="onboarding-pace"
        legend="A comfortable daily pace"
        value={paceMinutes}
        onChange={onPaceChange}
      />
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

function InstallStep({
  heading,
  saving,
  error,
  onBack,
  onFinish,
}: {
  heading: HeadingRef;
  /** The picks are being stored on the server. */
  saving: boolean;
  /** Why storing the picks failed, if it did. */
  error: string | null;
  onBack: () => void;
  onFinish: () => void;
}) {
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          Put it where LinkedIn was
        </h1>
        <p className="onboarding__lead">
          Each day&apos;s set has a real end. You can change your subjects and pace in Explore.
        </p>
      </div>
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
        Add it to your home screen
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

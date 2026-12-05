import {
  BATCH_SIZE_DEFAULT,
  BATCH_SIZES,
  type BatchSize,
  type SourceType,
} from '@learning-feed/shared';
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { useServices } from '../../app/services.js';
import {
  ONBOARDING_TOPICS_MAX,
  ONBOARDING_TOPICS_MIN,
  type OnboardingOptions,
} from '../../data/feed-source.js';
import { useOnboardingOptionsQuery } from '../../data/queries.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { deviceTimeZoneSetting, toUtcTimestamp } from '../../platform/clock.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { saveOnboarding, type OnboardingChoices } from './onboarding-store.js';
import { useApplyOnboardingMutation } from './use-apply-onboarding.js';
import './onboarding.css';

interface OnboardingScreenProps {
  onComplete: (choices: OnboardingChoices) => void;
}

/** First run only: topics, starter sources, batch size, then add to home screen. */
export function OnboardingScreen({ onComplete }: OnboardingScreenProps) {
  const query = useOnboardingOptionsQuery();
  if (query.data !== undefined) {
    return <OnboardingSteps options={query.data} onComplete={onComplete} />;
  }
  return (
    <main className="onboarding">
      <h1 className="visually-hidden">Welcome to Learning Feed</h1>
      {query.isError ? (
        <StatusPanel
          tone="error"
          title="Couldn't load the starting choices"
          actions={
            <button
              type="button"
              className="button button--primary"
              onClick={() => {
                void query.refetch();
              }}
            >
              Try again
            </button>
          }
        >
          Check your connection and try again.
        </StatusPanel>
      ) : (
        <StatusPanel tone="loading" title="Getting things ready…" />
      )}
    </main>
  );
}

const STEP_COUNT = 3;
type Step = 1 | 2 | 3;

const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  rss: 'Blog or newsletter',
  youtube: 'YouTube channel',
  hn: 'Hacker News',
};

function OnboardingSteps({
  options,
  onComplete,
}: {
  options: OnboardingOptions;
  onComplete: (choices: OnboardingChoices) => void;
}) {
  const { store, clock } = useServices();
  const [step, setStep] = useState<Step>(1);
  // Topics are picked by name (a suggestion has no id until it is created) and starter
  // sources by address; both are unique within the options.
  const [topicNames, setTopicNames] = useState<readonly string[]>([]);
  const [sourceUrls, setSourceUrls] = useState<readonly string[]>(() =>
    options.starterSources.map((source) => source.url),
  );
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
    const picked = {
      topics: options.topics.filter((topic) => topicNames.includes(topic.name)),
      sources: options.starterSources.filter((source) => sourceUrls.includes(source.url)),
      settings: { batchSize, ...deviceTimeZoneSetting() },
    };
    applyChoices.mutate(picked, {
      onSuccess: ({ topicIds }) => {
        const choices: OnboardingChoices = {
          topicIds,
          batchSize,
          completedAt: toUtcTimestamp(clock.now()),
        };
        saveOnboarding(store, choices);
        onComplete(choices);
      },
    });
  }

  return (
    <main className="onboarding">
      <p className="onboarding__step">
        Step {step} of {STEP_COUNT}
      </p>
      {step === 1 ? (
        <TopicsStep
          heading={heading}
          options={options}
          selected={topicNames}
          onChange={setTopicNames}
          onContinue={() => {
            setStep(2);
          }}
        />
      ) : null}
      {step === 2 ? (
        <SourcesStep
          heading={heading}
          options={options}
          selected={sourceUrls}
          onChange={setSourceUrls}
          onBack={() => {
            setStep(1);
          }}
          onContinue={() => {
            setStep(3);
          }}
        />
      ) : null}
      {step === 3 ? (
        <BatchSizeStep
          heading={heading}
          batchSize={batchSize}
          onChange={setBatchSize}
          saving={applyChoices.isPending}
          error={applyChoices.error === null ? null : finishErrorOf(applyChoices.error)}
          onBack={() => {
            applyChoices.reset();
            setStep(2);
          }}
          onFinish={finish}
        />
      ) : null}
    </main>
  );
}

type HeadingRef = RefObject<HTMLHeadingElement | null>;

/** What to say when storing the picks failed; the button then tries again. */
function finishErrorOf(error: Error): string {
  if (error instanceof RejectedRequestError) return error.message;
  return 'Could not save your choices. Check your connection and try again.';
}

function toggled(keys: readonly string[], key: string): readonly string[] {
  return keys.includes(key) ? keys.filter((candidate) => candidate !== key) : [...keys, key];
}

function TopicsStep({
  heading,
  options,
  selected,
  onChange,
  onContinue,
}: {
  heading: HeadingRef;
  options: OnboardingOptions;
  selected: readonly string[];
  onChange: (ids: readonly string[]) => void;
  onContinue: () => void;
}) {
  const atMax = selected.length >= ONBOARDING_TOPICS_MAX;
  const enough = selected.length >= ONBOARDING_TOPICS_MIN;
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          What do you want to get good at?
        </h1>
        <p className="onboarding__lead">
          Pick {ONBOARDING_TOPICS_MIN} to {ONBOARDING_TOPICS_MAX} topics. Your daily batch is built
          only from these and the sources you approve next.
        </p>
      </div>
      <div className="onboarding__topics" role="group" aria-label="Topics">
        {options.topics.map((topic) => {
          const isOn = selected.includes(topic.name);
          return (
            <button
              key={topic.name}
              type="button"
              className="onboarding__topic"
              aria-pressed={isOn}
              disabled={!isOn && atMax}
              onClick={() => {
                onChange(toggled(selected, topic.name));
              }}
            >
              {topic.name}
            </button>
          );
        })}
      </div>
      <div className="onboarding__footer">
        <p className="onboarding__count" role="status">
          {selected.length} of {ONBOARDING_TOPICS_MAX} picked
          {enough ? '' : `, at least ${String(ONBOARDING_TOPICS_MIN)} needed`}
        </p>
        <button
          type="button"
          className="button button--primary"
          disabled={!enough}
          onClick={onContinue}
        >
          Continue to sources
        </button>
      </div>
    </>
  );
}

function SourcesStep({
  heading,
  options,
  selected,
  onChange,
  onBack,
  onContinue,
}: {
  heading: HeadingRef;
  options: OnboardingOptions;
  selected: readonly string[];
  onChange: (ids: readonly string[]) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  return (
    <>
      <div className="onboarding__intro">
        <h1 className="onboarding__title" tabIndex={-1} ref={heading}>
          Approve your starter sources
        </h1>
        <p className="onboarding__lead">
          Untick any you do not want. You can add your own sources later.
        </p>
      </div>
      <fieldset className="onboarding__choices">
        <legend className="visually-hidden">Starter sources</legend>
        {options.starterSources.map((source) => (
          <label key={source.url} className="onboarding__choice">
            <input
              type="checkbox"
              checked={selected.includes(source.url)}
              onChange={() => {
                onChange(toggled(selected, source.url));
              }}
            />
            <span className="onboarding__choice-text">
              <span className="onboarding__choice-name">{source.name}</span>
              <span className="onboarding__choice-detail">{SOURCE_TYPE_LABELS[source.type]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="onboarding__footer">
        <p className="onboarding__count" role="status">
          {selected.length === 0
            ? 'Keep at least one source.'
            : `${String(selected.length)} approved`}
        </p>
        <div className="onboarding__buttons">
          <button type="button" className="button" onClick={onBack}>
            Back
          </button>
          <button
            type="button"
            className="button button--primary"
            disabled={selected.length === 0}
            onClick={onContinue}
          >
            Continue
          </button>
        </div>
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
      <fieldset className="onboarding__sizes">
        <legend className="visually-hidden">Cards per day</legend>
        {BATCH_SIZES.map((size) => (
          <label key={size} className="onboarding__size">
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

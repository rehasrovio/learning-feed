import { SUBJECTS, type FollowedSubjects, type SubjectSlug } from '@learning-feed/shared';
import { useId, useState } from 'react';
import { useSubjectsQuery, useUpdateSubjectsMutation } from '../../data/queries.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import './settings.css';

function sameSubjects(a: readonly SubjectSlug[], b: readonly SubjectSlug[]): boolean {
  return a.length === b.length && a.every((slug) => b.includes(slug));
}

type Subject = (typeof SUBJECTS)[number];

/**
 * One group of subject tiles. The groups follow what is saved, not the draft, so a tile
 * stays where it is while it is ticked or unticked, and moves after Save.
 */
function SubjectGroup({
  legend,
  subjects,
  draft,
  onChange,
}: {
  legend: string;
  subjects: readonly Subject[];
  draft: readonly SubjectSlug[];
  onChange: (subjects: readonly SubjectSlug[]) => void;
}) {
  if (subjects.length === 0) return null;
  return (
    <fieldset className="batch-settings__field">
      <legend className="batch-settings__label">{legend}</legend>
      <div className="tile-grid">
        {subjects.map((subject) => (
          <label key={subject.slug} className="tile">
            <input
              type="checkbox"
              checked={draft.includes(subject.slug)}
              onChange={(event) => {
                onChange(
                  event.target.checked
                    ? [...draft, subject.slug]
                    : draft.filter((slug) => slug !== subject.slug),
                );
              }}
            />
            {subject.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface FormProps {
  readonly saved: FollowedSubjects;
  readonly update: ReturnType<typeof useUpdateSubjectsMutation>;
}

function SubjectSettingsForm({ saved, update }: FormProps) {
  const ids = useId();
  const [draft, setDraft] = useState<readonly SubjectSlug[]>(saved.followed);
  const changed = !sameSubjects(draft, saved.followed);
  const error =
    update.error === null
      ? null
      : update.error instanceof RejectedRequestError
        ? update.error.message
        : 'Could not save just now. Check your connection and try again.';

  return (
    <form
      className="batch-settings"
      aria-labelledby={`${ids}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) update.mutate({ followed: [...draft] });
      }}
    >
      <h2 className="batch-settings__title" id={`${ids}-title`}>
        Subjects you follow
      </h2>
      <p className="batch-settings__hint">
        Learning Feed's own cards and lessons on these subjects join your daily set, easiest first.
      </p>
      <SubjectGroup
        legend="You follow"
        subjects={SUBJECTS.filter((subject) => saved.followed.includes(subject.slug))}
        draft={draft}
        onChange={setDraft}
      />
      <SubjectGroup
        legend="More subjects"
        subjects={SUBJECTS.filter((subject) => !saved.followed.includes(subject.slug))}
        draft={draft}
        onChange={setDraft}
      />
      <button
        className="button button--primary"
        type="submit"
        disabled={update.isPending || !changed}
      >
        {update.isPending ? 'Saving…' : 'Save subjects'}
      </button>
      {error === null ? null : (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {update.isSuccess && !changed ? (
        <p className="batch-settings__done" role="status">
          Saved. Your next batch includes these subjects.
        </p>
      ) : null}
    </form>
  );
}

/**
 * The library subjects the user follows (`/v1/subjects`, LF-45), then the others under
 * More subjects (LF-59): the daily build draws published cards and lessons from the
 * followed ones. Only subjects in `SUBJECTS` are offered, and a subject joins that list
 * once it has content. Shown in its loading and error states.
 */
export function SubjectSettings() {
  const subjects = useSubjectsQuery();
  const update = useUpdateSubjectsMutation();
  if (subjects.data === undefined) {
    return subjects.isError ? (
      <StatusPanel
        tone="error"
        title="Couldn't load your subjects"
        actions={
          <button
            className="button"
            type="button"
            onClick={() => {
              void subjects.refetch();
            }}
          >
            Try again
          </button>
        }
      >
        This device could not reach them just now.
      </StatusPanel>
    ) : (
      <StatusPanel tone="loading" title="Loading your subjects…" />
    );
  }
  // Keyed on the saved list so the form starts again from the server's copy after a save.
  return (
    <SubjectSettingsForm
      key={subjects.data.followed.join(',')}
      saved={subjects.data}
      update={update}
    />
  );
}

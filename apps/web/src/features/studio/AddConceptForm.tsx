import {
  CONTENT_SOURCES_MAX,
  createBacklogItemRequestSchema,
  DIFFICULTIES,
  SUBJECTS,
  type ContentType,
  type Difficulty,
  type SubjectSlug,
} from '@learning-feed/shared';
import { useId, useState } from 'react';
import { describeFailure, fieldErrorsOf, type FieldErrors } from './field-errors.js';
import { useAddToBacklog } from './studio-queries.js';
import { TextField } from './TextField.js';

/**
 * Adds a concept to the backlog: what to write (card or lesson), for which subject and
 * level, and the pages its draft must be grounded in. The draft appears in the queue once
 * the pages are collected and the draft is generated.
 */
export function AddConceptForm() {
  const ids = useId();
  const [subject, setSubject] = useState<SubjectSlug>('science');
  const [concept, setConcept] = useState('');
  const [type, setType] = useState<ContentType>('card');
  const [difficulty, setDifficulty] = useState<Difficulty>('beginner');
  const [urls, setUrls] = useState('');
  const [localErrors, setLocalErrors] = useState<FieldErrors>({});
  const [added, setAdded] = useState<string | null>(null);
  const add = useAddToBacklog();
  const failure = describeFailure(add.error);
  const errors = { ...failure.fields, ...localErrors };

  function submit() {
    setAdded(null);
    const parsed = createBacklogItemRequestSchema.safeParse({
      subject,
      concept,
      type,
      difficulty,
      referenceUrls: urls
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== ''),
    });
    if (!parsed.success) {
      setLocalErrors(fieldErrorsOf(parsed.error));
      return;
    }
    setLocalErrors({});
    add.mutate(parsed.data, {
      onSuccess: (item) => {
        setConcept('');
        setUrls('');
        setAdded(item.concept);
      },
    });
  }

  return (
    <form
      className="studio-card studio-add"
      aria-labelledby={`${ids}-title`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <h2 className="studio-card__title" id={`${ids}-title`}>
        Add a concept
      </h2>
      <div className="studio-add__row">
        <label className="studio-field">
          <span className="studio-field__label">Subject</span>
          <select
            className="studio-field__input"
            value={subject}
            onChange={(event) => {
              const chosen = SUBJECTS.find((option) => option.slug === event.target.value);
              if (chosen !== undefined) setSubject(chosen.slug);
            }}
          >
            {SUBJECTS.map((option) => (
              <option key={option.slug} value={option.slug}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
        <label className="studio-field">
          <span className="studio-field__label">Level</span>
          <select
            className="studio-field__input"
            value={difficulty}
            onChange={(event) => {
              const chosen = DIFFICULTIES.find((option) => option === event.target.value);
              if (chosen !== undefined) setDifficulty(chosen);
            }}
          >
            {DIFFICULTIES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="studio-add__type">
        <legend className="studio-field__label">Write a</legend>
        {(['card', 'lesson'] as const).map((option) => (
          <label key={option} className="studio-radio">
            <input
              type="radio"
              name={`${ids}-type`}
              value={option}
              checked={type === option}
              onChange={() => {
                setType(option);
              }}
            />
            {option === 'card' ? 'Card' : 'Lesson'}
          </label>
        ))}
      </fieldset>
      <TextField label="Concept" value={concept} onChange={setConcept} errors={errors['concept']} />
      <TextField
        label="Reference pages"
        hint={`One address per line, up to ${String(CONTENT_SOURCES_MAX)}. The draft may only use what these pages say.`}
        value={urls}
        onChange={setUrls}
        multiline
        rows={3}
        errors={Object.entries(errors)
          .filter(([path]) => path.startsWith('referenceUrls'))
          .flatMap(([, messages]) => messages)}
      />
      {failure.message !== null && Object.keys(failure.fields).length === 0 ? (
        <p className="field-error" role="alert">
          {failure.message}
        </p>
      ) : null}
      {added === null ? null : (
        <p className="studio-add__done" role="status">
          Added {added}. Its draft appears in the queue once it is written.
        </p>
      )}
      <button className="button button--primary" type="submit" disabled={add.isPending}>
        {add.isPending ? 'Adding…' : 'Add to backlog'}
      </button>
    </form>
  );
}

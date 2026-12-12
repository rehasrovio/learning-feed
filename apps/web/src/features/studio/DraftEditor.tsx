import {
  contentDocumentSchema,
  type ContentDocument,
  type QuickCheck,
  type StudioDraft,
} from '@learning-feed/shared';
import { useState } from 'react';
import { RejectedRequestError } from '../../data/request-errors.js';
import { describeFailure, fieldErrorsOf, type FieldErrors } from './field-errors.js';
import { useUpdateDraft } from './studio-queries.js';
import { TextField } from './TextField.js';

interface DraftEditorProps {
  itemId: string;
  draft: StudioDraft;
  /** Tells the review actions whether there are unsaved edits. */
  onDirtyChange: (dirty: boolean) => void;
  /** Reloads the item after a conflicting edit elsewhere. */
  onReload: () => void;
}

/** Errors for every path under `prefix`, for a group such as a lesson's sections. */
function errorsUnder(errors: FieldErrors, prefix: string): string[] {
  return Object.entries(errors)
    .filter(([path]) => path === prefix || path.startsWith(`${prefix}.`))
    .flatMap(([, messages]) => messages);
}

/**
 * A reader block's text (LF-60): blocks are optional, so clearing the field removes the block
 * rather than leaving an empty one the schema would refuse.
 */
function withBlock<Body extends object>(body: Body, field: string, value: string): Body {
  const rest = Object.fromEntries(Object.entries(body).filter(([key]) => key !== field));
  return (value.trim() === '' ? rest : { ...rest, [field]: value }) as Body;
}

/**
 * Edits the draft's text field by field. The document is checked against the shared
 * schema before it is sent, and the server's field errors appear next to the same fields.
 * Saving sends the ETag the draft was opened with, so an edit made elsewhere in the
 * meantime is never overwritten: the editor is told to reload instead.
 */
export function DraftEditor({ itemId, draft, onDirtyChange, onReload }: DraftEditorProps) {
  const [document, setDocument] = useState<ContentDocument>(draft.document);
  const [localErrors, setLocalErrors] = useState<FieldErrors>({});
  const update = useUpdateDraft(itemId);
  const failure = describeFailure(update.error);
  const errors: FieldErrors = { ...failure.fields, ...localErrors };
  const conflict = update.error instanceof RejectedRequestError && update.error.type === 'conflict';

  function change(next: ContentDocument) {
    setDocument(next);
    onDirtyChange(true);
  }

  function save() {
    const parsed = contentDocumentSchema.safeParse(document);
    if (!parsed.success) {
      setLocalErrors(fieldErrorsOf(parsed.error, 'document'));
      return;
    }
    setLocalErrors({});
    update.mutate(
      {
        etag: draft.etag,
        request: { document: parsed.data, claims: draft.claims, sourceIds: draft.sourceIds },
      },
      {
        onSuccess: () => {
          onDirtyChange(false);
        },
      },
    );
  }

  const title = (
    <TextField
      label="Title"
      value={document.title}
      onChange={(value) => {
        change({ ...document, title: value });
      }}
      errors={errors['document.title']}
    />
  );

  return (
    <form
      className="studio-card"
      aria-label="Draft"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <h2 className="studio-card__title">Draft</h2>
      {title}
      {document.type === 'card' ? (
        <>
          {(
            [
              ['learningObjective', 'Learning objective', 2],
              ['explanation', 'Explanation', 6],
              ['example', 'Example', 4],
              ['takeaway', 'Takeaway (Remember this)', 2],
            ] as const
          ).map(([field, label, rows]) => (
            <TextField
              key={field}
              label={label}
              value={document.body[field]}
              multiline
              rows={rows}
              onChange={(value) => {
                change({ ...document, body: { ...document.body, [field]: value } });
              }}
              errors={errors[`document.body.${field}`]}
            />
          ))}
          {(
            [
              ['keyIdea', 'Key idea', 2],
              ['whyItMatters', 'Why it matters', 3],
              ['tryIt', 'Try it', 2],
            ] as const
          ).map(([field, label, rows]) => (
            <TextField
              key={field}
              label={label}
              value={document.body[field] ?? ''}
              multiline
              rows={rows}
              onChange={(value) => {
                change({ ...document, body: withBlock(document.body, field, value) });
              }}
              errors={errors[`document.body.${field}`]}
            />
          ))}
          {document.body.quickCheck === undefined ? null : (
            <QuickCheckSummary check={document.body.quickCheck} />
          )}
        </>
      ) : (
        <>
          <TextField
            label="Learning objective"
            value={document.body.learningObjective}
            multiline
            rows={2}
            onChange={(value) => {
              change({ ...document, body: { ...document.body, learningObjective: value } });
            }}
            errors={errors['document.body.learningObjective']}
          />
          {(
            [
              ['keyIdea', 'Key idea', 2],
              ['tryIt', 'Try it', 2],
              ['takeaway', 'Remember this', 2],
            ] as const
          ).map(([field, label, rows]) => (
            <TextField
              key={field}
              label={label}
              value={document.body[field] ?? ''}
              multiline
              rows={rows}
              onChange={(value) => {
                change({ ...document, body: withBlock(document.body, field, value) });
              }}
              errors={errors[`document.body.${field}`]}
            />
          ))}
          <fieldset className="studio-group">
            <legend className="studio-field__label">Sections</legend>
            {errorsUnder(errors, 'document.body.sections').length > 0 ? (
              <p className="field-error">
                {errorsUnder(errors, 'document.body.sections').join(' ')}
              </p>
            ) : null}
            {document.body.sections.map((section, index) => {
              const setSection = (patch: Partial<typeof section>) => {
                const sections = document.body.sections.map((existing, at) =>
                  at === index ? { ...existing, ...patch } : existing,
                );
                change({ ...document, body: { ...document.body, sections } });
              };
              return (
                <div key={index} className="studio-group__item">
                  <TextField
                    label={`Section ${String(index + 1)} heading`}
                    value={section.heading}
                    onChange={(value) => {
                      setSection({ heading: value });
                    }}
                  />
                  <TextField
                    label={`Section ${String(index + 1)} text`}
                    value={section.body}
                    multiline
                    rows={8}
                    onChange={(value) => {
                      setSection({ body: value });
                    }}
                  />
                </div>
              );
            })}
          </fieldset>
          <fieldset className="studio-group">
            <legend className="studio-field__label">Questions</legend>
            {document.body.questions.map((question, index) => {
              const setQuestion = (patch: Partial<typeof question>) => {
                const questions = document.body.questions.map((existing, at) =>
                  at === index ? { ...existing, ...patch } : existing,
                );
                change({ ...document, body: { ...document.body, questions } });
              };
              return (
                <div key={index} className="studio-group__item">
                  <TextField
                    label={`Question ${String(index + 1)}`}
                    value={question.question}
                    onChange={(value) => {
                      setQuestion({ question: value });
                    }}
                  />
                  <TextField
                    label={`Answer ${String(index + 1)}`}
                    value={question.answer}
                    multiline
                    rows={2}
                    onChange={(value) => {
                      setQuestion({ answer: value });
                    }}
                  />
                </div>
              );
            })}
          </fieldset>
        </>
      )}
      {conflict ? (
        <div className="field-error" role="alert">
          <p>Someone changed this draft since you opened it. Your edits were not saved.</p>
          <button className="button" type="button" onClick={onReload}>
            Reload the draft
          </button>
        </div>
      ) : failure.message !== null ? (
        <p className="field-error" role="alert">
          {failure.message}
        </p>
      ) : null}
      {Object.keys(localErrors).length > 0 ? (
        <p className="field-error" role="alert">
          Check the highlighted fields.
        </p>
      ) : null}
      <button className="button button--primary" type="submit" disabled={update.isPending}>
        {update.isPending ? 'Saving…' : 'Save draft'}
      </button>
    </form>
  );
}

/** The card's quick check as the writer drew it; editing it is a follow-up. */
function QuickCheckSummary({ check }: { readonly check: QuickCheck }) {
  return (
    <div className="studio-field">
      <p className="studio-field__label">Quick check</p>
      <p>{check.question}</p>
      <ol>
        {check.options.map((option, index) => (
          <li key={option}>
            {option}
            {index === check.answerIndex ? ' (right answer)' : ''}
          </li>
        ))}
      </ol>
    </div>
  );
}

import type { StudioContentDetail } from '@learning-feed/shared';
import { useEffect, useRef, useState } from 'react';
import { describeFailure } from './field-errors.js';
import { useReviewAction } from './studio-queries.js';
import { TextField } from './TextField.js';

type Pending = 'approve' | 'reject' | 'regenerate' | 'archive' | null;

interface ReviewActionsProps {
  detail: StudioContentDetail;
  /** Unsaved edits: approving now would publish the saved text, not what is on screen. */
  dirty: boolean;
}

/**
 * Approve, reject, send back and archive. Each takes a second, explicit step: approve and
 * archive ask for confirmation, reject asks for a reason and send-back for a note. The
 * confirming control takes focus, so the whole flow works from the keyboard.
 */
export function ReviewActions({ detail, dirty }: ReviewActionsProps) {
  const [pending, setPending] = useState<Pending>(null);
  const [text, setText] = useState('');
  const confirmRef = useRef<HTMLButtonElement>(null);
  const action = useReviewAction(detail.item.id);
  const failure = describeFailure(action.error);
  const { draft } = detail;
  const archived = detail.item.status === 'archived';

  useEffect(() => {
    if (pending === 'approve' || pending === 'archive') confirmRef.current?.focus();
  }, [pending]);

  function finish() {
    setPending(null);
    setText('');
  }

  const approveBlocker =
    draft === null
      ? 'There is no draft to approve.'
      : draft.reviewState !== 'awaiting_review'
        ? 'Only a draft awaiting review can be approved.'
        : draft.checks?.outcome !== 'passed'
          ? 'Fix the failing checks before approving.'
          : dirty
            ? 'Save your edits before approving.'
            : null;
  const nextVersion = (detail.item.publishedVersion ?? 0) + 1;

  return (
    <section className="studio-card" aria-labelledby="studio-actions-title">
      <h2 className="studio-card__title" id="studio-actions-title">
        Decision
      </h2>
      {archived ? <p>This item is archived.</p> : null}
      {pending === null && !archived ? (
        <div className="studio-actions">
          <button
            className="button button--primary"
            type="button"
            disabled={approveBlocker !== null}
            aria-describedby={approveBlocker === null ? undefined : 'studio-approve-blocker'}
            onClick={() => {
              setPending('approve');
            }}
          >
            Approve
          </button>
          {draft?.reviewState === 'awaiting_review' ? (
            <button
              className="button"
              type="button"
              onClick={() => {
                setPending('reject');
              }}
            >
              Reject
            </button>
          ) : null}
          {draft !== null && draft.reviewState !== 'regeneration_requested' ? (
            <button
              className="button"
              type="button"
              onClick={() => {
                setPending('regenerate');
              }}
            >
              Send back for a rewrite
            </button>
          ) : null}
          <button
            className="button"
            type="button"
            onClick={() => {
              setPending('archive');
            }}
          >
            Archive
          </button>
        </div>
      ) : null}
      {pending === null && approveBlocker !== null && !archived ? (
        <p className="studio-field__hint" id="studio-approve-blocker">
          {approveBlocker}
        </p>
      ) : null}

      {pending === 'approve' && draft !== null ? (
        <div className="studio-confirm" role="group" aria-label="Confirm approval">
          <p>
            Publish “{draft.document.title}” as version {nextVersion}? Readers will see it.
          </p>
          <button
            ref={confirmRef}
            className="button button--primary"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              action.mutate({ kind: 'approve', etag: draft.etag }, { onSuccess: finish });
            }}
          >
            Publish version {nextVersion}
          </button>
          <button className="button" type="button" onClick={finish}>
            Cancel
          </button>
        </div>
      ) : null}

      {pending === 'archive' ? (
        <div className="studio-confirm" role="group" aria-label="Confirm archiving">
          <p>Archive this item? Readers will no longer see it.</p>
          <button
            ref={confirmRef}
            className="button button--primary"
            type="button"
            disabled={action.isPending}
            onClick={() => {
              action.mutate({ kind: 'archive' }, { onSuccess: finish });
            }}
          >
            Archive item
          </button>
          <button className="button" type="button" onClick={finish}>
            Cancel
          </button>
        </div>
      ) : null}

      {pending === 'reject' || pending === 'regenerate' ? (
        <form
          className="studio-confirm"
          aria-label={pending === 'reject' ? 'Reject the draft' : 'Send back for a rewrite'}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() === '') return;
            action.mutate(
              pending === 'reject'
                ? { kind: 'reject', reason: text }
                : { kind: 'regenerate', note: text },
              { onSuccess: finish },
            );
          }}
        >
          <TextField
            label={
              pending === 'reject' ? 'Why is it rejected?' : 'What should the rewrite do better?'
            }
            value={text}
            onChange={setText}
            multiline
            rows={3}
            errors={action.isIdle && text.trim() === '' ? [] : undefined}
          />
          <button
            className="button button--primary"
            type="submit"
            disabled={action.isPending || text.trim() === ''}
          >
            {pending === 'reject' ? 'Reject draft' : 'Send back'}
          </button>
          <button className="button" type="button" onClick={finish}>
            Cancel
          </button>
        </form>
      ) : null}

      {failure.message === null ? null : (
        <p className="field-error" role="alert">
          {failure.message}
        </p>
      )}
    </section>
  );
}

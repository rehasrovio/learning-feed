import { useState } from 'react';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { DraftEditor } from './DraftEditor.js';
import { ReviewActions } from './ReviewActions.js';
import { ChecksPanel, HistoryPanel, SourcesPanel } from './ReviewPanels.js';
import { useStudioItem } from './studio-queries.js';

const STATE_LABELS = {
  awaiting_review: 'Draft awaiting review',
  rejected: 'Draft rejected',
  regeneration_requested: 'Being rewritten with your note',
} as const;

interface ReviewViewProps {
  itemId: string;
  onBack: () => void;
}

/** One item under review: the draft and its checks beside the sources it rests on. */
export function ReviewView({ itemId, onBack }: ReviewViewProps) {
  const item = useStudioItem(itemId);
  const [dirty, setDirty] = useState(false);

  const back = (
    <button className="button studio-back" type="button" onClick={onBack}>
      Back to the queue
    </button>
  );

  const { data: detail } = item;
  if (detail === undefined) {
    return (
      <>
        {back}
        {item.isError ? (
          <StatusPanel
            tone="error"
            title="Couldn't load this item"
            actions={
              <button
                className="button"
                type="button"
                onClick={() => {
                  void item.refetch();
                }}
              >
                Try again
              </button>
            }
          />
        ) : (
          <StatusPanel tone="loading" title="Loading the item…" />
        )}
      </>
    );
  }

  const { draft } = detail;
  const status =
    draft !== null
      ? STATE_LABELS[draft.reviewState]
      : detail.item.status === 'published'
        ? `Published as version ${String(detail.item.publishedVersion ?? 1)}`
        : detail.item.status === 'archived'
          ? 'Archived'
          : 'Waiting for its sources and first draft';

  return (
    <>
      {back}
      <header className="studio-review__header">
        <h2 className="studio-review__title">{draft?.document.title ?? detail.item.concept}</h2>
        <p className="studio-review__meta" role="status">
          {detail.item.type === 'card' ? 'Card' : 'Lesson'} · {detail.item.subject} ·{' '}
          {detail.item.difficulty} · {status}
        </p>
        {draft?.regenerationNote == null ? null : (
          <p>Note for the rewrite: {draft.regenerationNote}</p>
        )}
      </header>
      <div className="studio-review">
        <div className="studio-review__draft">
          {draft === null ? null : <ChecksPanel draft={draft} />}
          {draft === null || draft.reviewState === 'regeneration_requested' ? null : (
            <DraftEditor
              key={draft.etag}
              itemId={itemId}
              draft={draft}
              onDirtyChange={setDirty}
              onReload={() => {
                setDirty(false);
                void item.refetch();
              }}
            />
          )}
          <ReviewActions detail={detail} dirty={dirty} />
          <HistoryPanel detail={detail} />
        </div>
        <div className="studio-review__sources">
          <SourcesPanel detail={detail} />
        </div>
      </div>
    </>
  );
}

import { SOURCE_TOPICS_MAX } from '@learning-feed/shared';
import { useTopicsQuery } from '../../data/queries.js';

interface TopicPickerProps {
  /** Ids of the topics ticked so far. */
  selected: readonly string[];
  onChange: (topicIds: readonly string[]) => void;
}

/**
 * Files a new source under some of the user's topics (`GET /v1/topics`). Optional: a
 * source with no topics still feeds the batch, ranked by its items' own tags. Every state
 * of the list is shown, and a failure to load it never blocks adding the source.
 */
export function TopicPicker({ selected, onChange }: TopicPickerProps) {
  const topics = useTopicsQuery();
  const atMax = selected.length >= SOURCE_TOPICS_MAX;

  return (
    <fieldset className="topic-picker">
      <legend className="topic-picker__legend">Topics (optional)</legend>
      {topics.data === undefined ? (
        topics.isError ? (
          <p className="topic-picker__note" role="alert">
            Couldn&apos;t load your topics. You can add the source without them.{' '}
            <button
              type="button"
              className="topic-picker__retry"
              onClick={() => {
                void topics.refetch();
              }}
            >
              Try again
            </button>
          </p>
        ) : (
          <p className="topic-picker__note" role="status">
            Loading your topics…
          </p>
        )
      ) : topics.data.length === 0 ? (
        <p className="topic-picker__note">No topics yet. The ones you pick at setup show here.</p>
      ) : (
        <div className="topic-picker__options">
          {topics.data.map((topic) => {
            const isOn = selected.includes(topic.id);
            return (
              <label key={topic.id} className="topic-picker__option">
                <input
                  type="checkbox"
                  checked={isOn}
                  disabled={!isOn && atMax}
                  onChange={() => {
                    onChange(
                      isOn ? selected.filter((id) => id !== topic.id) : [...selected, topic.id],
                    );
                  }}
                />
                <span>{topic.name}</span>
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

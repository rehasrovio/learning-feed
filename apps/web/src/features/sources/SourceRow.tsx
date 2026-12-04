import {
  SOURCE_WEIGHT_MAX,
  SOURCE_WEIGHT_MIN,
  type SourceView,
  type UpdateSourceRequest,
} from '@learning-feed/shared';
import { useId, useState } from 'react';
import { useServices } from '../../app/services.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { useUpdateSourceMutation } from '../../data/queries.js';
import { formatCount, formatLastFetched, formatSourceType } from '../../platform/format.js';

/** What each step of the five-step weight means; 3 is neutral (see `sourceWeightSchema`). */
const WEIGHT_LABELS: Readonly<Record<number, string>> = {
  1: 'much less',
  2: 'less',
  3: 'neutral',
  4: 'more',
  5: 'much more',
};

const WEIGHTS: readonly number[] = Array.from(
  { length: SOURCE_WEIGHT_MAX - SOURCE_WEIGHT_MIN + 1 },
  (_, index) => SOURCE_WEIGHT_MIN + index,
);

function hostOf(url: string): string {
  return new URL(url).hostname;
}

/**
 * One source: its type, address and numbers, with weight and mute controls. A change is
 * sent at once; the controls show the requested value while it is saving, and on failure
 * the stored value comes back and the row says so.
 */
export function SourceRow({ source }: { source: SourceView }) {
  const { clock } = useServices();
  const ids = useId();
  const update = useUpdateSourceMutation();
  // Set in the same render as the click, so a controlled control never flicks back to the
  // stored value before the request starts.
  const [requested, setRequested] = useState<UpdateSourceRequest | null>(null);
  const saving = requested !== null;
  const weight = requested?.weight ?? source.weight;
  const muted = requested?.muted ?? source.muted;
  const { stats } = source;

  function change(changes: UpdateSourceRequest) {
    setRequested(changes);
    update.mutate(
      { id: source.id, changes },
      {
        onSettled: () => {
          setRequested(null);
        },
      },
    );
  }

  return (
    <li className="source-row">
      <div className="source-row__head">
        <h2 className="source-row__name" id={`${ids}-name`}>
          {source.name}
        </h2>
        <span className="chip">{formatSourceType(source.type)}</span>
        {source.muted ? <span className="chip source-row__muted">Muted</span> : null}
      </div>
      <p className="source-row__host">{hostOf(source.url)}</p>

      <p className="source-row__updated">{formatLastFetched(stats.lastFetchedAt, clock.now())}</p>
      <p className="source-row__window">Last 30 days</p>
      <dl className="source-row__stats">
        <div>
          <dt>Fetched</dt>
          <dd>{formatCount(stats.itemsLast30Days, 'item', 'items')}</dd>
        </div>
        <div>
          <dt>Shown</dt>
          <dd>{formatCount(stats.shownLast30Days, 'card', 'cards')}</dd>
        </div>
        <div>
          <dt>Saved</dt>
          <dd>
            {stats.savedLast30Days === null
              ? 'Not tracked yet'
              : formatCount(stats.savedLast30Days, 'item', 'items')}
          </dd>
        </div>
        <div>
          <dt>Skipped</dt>
          <dd>{formatCount(stats.skippedLast30Days, 'item', 'items')}</dd>
        </div>
      </dl>
      {stats.lastFetchError === null ? null : (
        <p className="source-row__fetch-error">Last fetch failed: {stats.lastFetchError}</p>
      )}

      <div className="source-row__controls">
        <div className="source-row__weight">
          <label htmlFor={`${ids}-weight`}>Weight</label>
          {/* The visible label says "Weight"; the full name tells rows apart when read aloud. */}
          <select
            id={`${ids}-weight`}
            aria-label={`Weight for ${source.name}`}
            value={weight}
            disabled={saving}
            onChange={(event) => {
              change({ weight: Number(event.target.value) });
            }}
          >
            {WEIGHTS.map((value) => (
              <option key={value} value={value}>
                {`${String(value)} · ${WEIGHT_LABELS[value] ?? ''}`}
              </option>
            ))}
          </select>
        </div>
        <label className="source-row__mute" htmlFor={`${ids}-mute`}>
          <input
            id={`${ids}-mute`}
            type="checkbox"
            role="switch"
            aria-label={`Mute ${source.name}`}
            checked={muted}
            disabled={saving}
            onChange={(event) => {
              change({ muted: event.target.checked });
            }}
          />
          <span>Mute</span>
        </label>
      </div>
      {update.error === null ? null : (
        <p className="field-error" role="alert">
          {update.error instanceof RejectedRequestError
            ? update.error.message
            : 'Could not save that change. Check your connection and try again.'}
        </p>
      )}
    </li>
  );
}
